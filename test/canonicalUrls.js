const { describe, it, beforeEach, afterEach } = require('node:test')

const assert = require('assert')
const express = require('express')
const http = require('http')
const path = require('path')
const { once } = require('events')
const { text } = require('stream/consumers')
const captureLogs = require('./util/captureLogs')
const closeServers = require('./util/closeServers')
const fs = require('./util/fs')
const expressVersion = require('../lib/tools/expressVersion')
const roosevelt = require('../roosevelt')

describe('canonicalUrls', () => {
  const appDir = path.join(__dirname, 'app/canonicalUrls')
  const port = 30131
  const wildcard = expressVersion(appDir) >= 5 ? '*rest' : '*'
  let app

  // starts an app with routes for the paths listed, each of which answers with the canonical url of its page
  async function start ({ routes = [], define, ...options } = {}) {
    const page = (req, res) => res.send(app.expressApp.get('sitemap').canonical(req))
    app = roosevelt({
      appDir,
      logging: { methods: { http: false } },
      http: { port },
      csrfProtection: false,
      expressSession: false,
      frontendReload: { enable: false },
      sitemap: { baseUrl: 'https://example.com' },
      onBeforeControllers: app => {
        define?.(app.get('router'), app, page)
        for (const route of routes) app.get('router').get(route, page)
      },
      ...options
    })
    await app.startServer()
  }

  // requests a path exactly as it is written
  async function get (address, method = 'GET') {
    const [response] = await once(http.request({ port, path: address, method, agent: false }).end(), 'response')
    return { status: response.statusCode, headers: response.headers, body: await text(response) }
  }

  // checks where each address leads: to another one, or to a page at the address itself if there is none
  async function check (addresses) {
    for (const [address, destination] of Object.entries(addresses)) {
      const { status, headers } = await get(address)
      assert.deepStrictEqual({ address, status, destination: headers.location }, { address, status: destination ? 301 : 200, destination })
      if (destination) assert.strictEqual((await get(destination)).status, 200, `${destination}, which ${address} leads to`)
    }
  }

  beforeEach(() => {
    captureLogs.start()
  })

  afterEach(async () => {
    await closeServers(app?.expressApp)
    app = undefined
    fs.rmSync(appDir, { recursive: true, force: true })
  })

  it('should redirect to the way the route is written, leaving what its parameters match as it is', async () => {
    await start({ routes: ['/', '/about', '/Contact', '/docs/', '/profile/:username', '/articles/:id/Edit'] })

    await check({
      '/About': '/about',
      '/about/': '/about',
      '/ABOUT/?page=2&next=/A/?': '/about?page=2&next=/A/?',
      '/contact': '/Contact',
      '/docs': '/docs/',
      '/Docs/': '/docs/',
      '/Profile/DSOmo/': '/profile/DSOmo',
      '/profile/caf%C3%A9/': '/profile/caf%C3%A9',
      '/articles/A1/edit/': '/articles/A1/Edit'
    })
    await check({ '/': undefined, '/?A=B/': undefined, '/about?Page=2': undefined, '/Contact': undefined, '/docs/': undefined, '/profile/DSOmo': undefined })
    assert.strictEqual((await get('/About', 'HEAD')).headers.location, '/about')
    assert.strictEqual((await get('/About')).headers['cache-control'], 'no-store')
  })

  it('should go by the path that matches when a route has more than one, and by what a wildcard or an optional part cannot match', async () => {
    await start({
      routes: [
        ['/', '/home', '/news', '/news-room', '/news/:id/', '/news/:id/Comments'],
        `/files/${wildcard}`,
        expressVersion(appDir) >= 5 ? '/films{/:film}' : '/films/:film?',
        /^\/posts-\d+\/?$/i
      ]
    })

    await check({
      '/Home': '/home',
      '/News/': '/news',
      '/News-Room': '/news-room',
      '/News/Five': '/news/Five/',
      '/news/Five/comments': '/news/Five/Comments',
      '/Files/Dir/': '/files/Dir/', // a wildcard can match the slash
      '/Films/Alien/': '/films/Alien',
      '/Films/': '/films'
    })
    await check({ '/files/Dir/': undefined, '/files/Dir': undefined, '/Posts-12/': undefined })
  })

  it('should leave alone a request that no page answers, or that is not for a page', async () => {
    await start({ define: router => router.post('/form', (req, res) => res.send('posted')), routes: ['/about'] })

    for (const address of ['/Missing/', '/about//', '//about', '/form/']) assert.strictEqual((await get(address)).status, 404, address)
    assert.strictEqual((await get('/Form/', 'POST')).body, 'posted')
    assert.strictEqual((await get('/About/%zz')).status, 400)
  })

  it('should know the routes that a controller adds to the app, or to a router of its own', async () => {
    fs.outputFileSync(path.join(appDir, 'mvc/controllers/users.js'), `module.exports = (router, app) => {
      const page = (req, res) => res.send(app.get('sitemap').canonical(req))
      const users = app.get('express').Router()
      users.get('/', page)
      users.get('/:name/edit', page)
      router.use('/users', users)
      app.get('/on-the-app', page)
    }`)
    await start()

    await check({ '/users/': '/users', '/users/Jo/Edit/': '/users/Jo/edit', '/On-The-App/': '/on-the-app' })
  })

  it('should leave alone an address that a folder or another app answers, which can have rules of their own', async () => {
    for (const file of ['public/images/a.txt', 'public/two words/a.txt', 'other/index.html', 'early/a.txt', 'root/folder/a.txt']) fs.outputFileSync(path.join(appDir, file), 'a file')
    const folder = name => express.static(path.join(appDir, name))
    const pages = (router, app, page) => {
      const blog = express()
      blog.get('/post', (req, res) => res.send('a post'))
      router.use('/blog', blog)
      router.use('/other', folder('other'))
    }
    await start({ routes: ['/:page', '/about/us'], define: pages, onBeforeMiddleware: app => app.use('/early', folder('early')) })

    // express redirects a folder to its address with a slash on the end, so none of these can lead back to the one without it
    await check({ '/images': '/images/', '/other': '/other/', '/early': '/early/', '/page/': '/page' })
    await check({ '/two%20words/': undefined, '/Blog/Post/': undefined })
    await closeServers(app.expressApp)

    // a folder served from the root could answer any address
    await start({ routes: ['/:page'], define: (router, app) => app.use(folder('root')) })
    await check({ '/folder': '/folder/', '/page/': undefined })
  })

  it('should never lead to another site', async () => {
    await start({ canonicalUrls: { lowercase: true }, routes: ['/', `/${wildcard}`] })

    await check({ '//example.org/': '/example.org', '//Example.org': '/example.org', '/\\example.org/': '/example.org', '///': '/' })
  })

  it('should put what parameters match in lowercase too when `lowercase` is set, other than in the addresses that keep their capitals', async () => {
    await start({
      canonicalUrls: { lowercase: true, keepCapitals: ['/profile/*', '/files/**'] },
      routes: ['/About', '/profile/:username', `/files/${wildcard}`, '/.well-known/:name', `/${wildcard}`]
    })

    await check({
      '/about': '/About', // the way the route is written comes first
      '/News/Today/': '/news/today',
      '/Caf%C3%A9%2FBar': '/caf%C3%A9%2Fbar',
      '/Profile/DSOmo/': '/profile/DSOmo',
      '/profile/.DSOmo/': '/profile/.DSOmo',
      '/Files/Dir/A/': '/files/Dir/A/'
    })
    await check({ '/About': undefined, '/profile/DSOmo': undefined, '/files/Dir/A': undefined, '/.well-known/AbC': undefined })
  })

  it('should keep what the app takes off the start of an address, such as a language', async () => {
    await start({
      routes: ['/', '/about'],
      onBeforeMiddleware: app => app.use((req, res, next) => {
        req.url = req.url.replace(/^\/+(en|de)(?=\/)/, '').replace('/old-', '/')
        next()
      })
    })

    await check({ '/en/About/': '/en/about', '/de/about/?a=b': '/de/about?a=b', '//en/about/': '/en/about', '/About/': '/about' })
    await check({ '/en/about': undefined, '/en/': undefined, '/old-about/': undefined })
  })

  it('should keep the prefix of an app that has one', async () => {
    fs.outputFileSync(path.join(appDir, 'public/images/a.txt'), 'a file')
    await start({ routePrefix: 'Shop', routes: ['/', '/about', '/:page'] })

    await check({ '/Shop/about/': '/Shop/about', '/shop/About': '/Shop/about', '/shop/': '/Shop/', '/Shop/images': '/Shop/images/' })
    await check({ '/Shop/': undefined })
  })

  it('should give a page the same canonical url at every address it can be reached at, even when they are not redirected', async () => {
    await start({ canonicalUrls: false, routes: ['/', '/About', '/docs/', '/profile/:username', `/files/${wildcard}`, /^\/posts-\d+\/?$/] })

    for (const [canonical, addresses] of Object.entries({
      '/': ['/', '/?a=b'],
      '/About': ['/About', '/about', '/ABOUT/', '/about/?a=b'],
      '/docs/': ['/docs/', '/docs', '/Docs'],
      '/profile/DSOmo': ['/profile/DSOmo', '/Profile/DSOmo/'],
      '/files/Dir/': ['/Files/Dir/'],
      '/posts-12/': ['/posts-12/']
    })) for (const address of addresses) assert.strictEqual((await get(address)).body, `https://example.com${canonical}`, address)
  })
})
