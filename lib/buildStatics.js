// runs every step that turns the app's source files into static files
//
// this lives in one place so that the watcher can run it again without its sequence drifting from the one used at startup
//
// `options.pages` is how a rebuild says which static pages the edited files affect: undefined for all of them, or the list of pages to render, which may be empty when nothing a page is built from changed. `options.files` is the edited files themselves
const minifyHtmlAttributes = require('./minifyHtmlAttributes')

module.exports = async (app, options = {}) => {
  const params = app.get('params')

  // fire user-defined onBeforeStatics event
  //
  // this comes first so that nothing has been written yet when it runs
  //
  // it runs on a rebuild too, because the models it sets up can be derived from the very files that changed
  if (params.onBeforeStatics && typeof params.onBeforeStatics === 'function') await Promise.resolve(params.onBeforeStatics(app))

  require('./generateSymlinks')(app)

  require('./copyFiles')(app)

  await require('./preprocessViewsAndStatics')(app)

  // the static pages use the same classes, ids, and data attributes as the views, css, and js, so minifying them has to wait until every page has been rendered, and has to be done before any of them is written and before the css and js are built
  await require('./preprocessStaticPages')(app, {
    ...options,
    beforeWriting: minifyHtmlAttributes.isEnabled(params) ? pages => minifyHtmlAttributes(app, pages) : undefined
  })

  await require('./preprocessCss')(app)

  await require('./controllersBundler')(app)

  await require('./viewsBundler')(app)

  await require('./generateClientModels')(app)

  await require('./jsBundler')(app)

  // save what was built so the next run can skip the files that did not change
  app.get('buildCache').save()
}
