// checks whether this machine trusts the authority that signed the app's https certificate, and works out how to install mkcert if not
const fs = require('fs')
const tls = require('tls')

// a pem without its header, footer, and line breaks, for comparing two of them
function pemBody (pem) {
  return pem.replace(/-----[^-]*-----/g, '').replace(/[^A-Za-z0-9+/=]/g, '')
}

// true or false for whether the operating system trusts an authority, or null if that cannot be worked out. firefox has a list of its own that this does not check
function isTrustedByOS (caCertPath) {
  try {
    const authority = pemBody(fs.readFileSync(caCertPath, 'utf8'))
    return authority ? tls.getCACertificates('system').some(pem => pemBody(pem) === authority) : null
  } catch {
    return null
  }
}

function mkcertInstallCommand () {
  if (process.platform === 'darwin') return 'brew install mkcert nss'
  if (process.platform === 'win32') return 'choco install mkcert'
  const isFedora = fs.existsSync('/etc/os-release') && /fedora|rhel|centos/i.test(fs.readFileSync('/etc/os-release', 'utf8'))
  return isFedora ? 'sudo dnf install mkcert nss-tools' : 'sudo apt install mkcert libnss3-tools'
}

module.exports = { isTrustedByOS, mkcertInstallCommand }
