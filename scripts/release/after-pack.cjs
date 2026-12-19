const fs = require('node:fs')
const path = require('node:path')
const { writeRuntimeManifest } = require('./runtime-manifest.cjs')
const { runtimeRequirements } = require('./runtime-requirements.cjs')
const { Arch } = require('builder-util')
const verifyPackagedPptRuntime = require('../verify/verify-packaged-ppt-runtime.cjs')
const { afterPack: verifyOfficeRuntime } = require('../verify/verify-office-runtime.cjs')
const { verifyAsarUnpack } = require('../verify/verify-asar-unpack.cjs')
const { verifyPackagedHarness } = require('../verify/verify-packaged-harness.cjs')

/** Directory builds never get electron-builder's app-update.yml: on macOS it is written only for zip/dmg. */
function writeAppUpdateConfig(context, resourcesDir) {
  const target = path.join(resourcesDir, 'app-update.yml')
  if (fs.existsSync(target)) return
  const publish = context.packager.config.publish
  const entries = Array.isArray(publish) ? publish : publish ? [publish] : []
  const cacheDir = context.packager.appInfo.updaterCacheDirName
  const github = entries.find(item => item && item.provider === 'github' && typeof item.owner === 'string' && typeof item.repo === 'string')
  if (github) {
    const releaseType = typeof github.releaseType === 'string' ? github.releaseType : 'release'
    fs.writeFileSync(
      target,
      `owner: ${github.owner}\nrepo: ${github.repo}\nprovider: github\nreleaseType: ${releaseType}\nupdaterCacheDirName: ${cacheDir}\n`
    )
    return
  }
  const generic = entries.find(item => item && item.provider === 'generic' && typeof item.url === 'string')
  if (generic) {
    fs.writeFileSync(target, `provider: generic\nurl: ${generic.url}\nupdaterCacheDirName: ${cacheDir}\n`)
    return
  }
  fs.writeFileSync(
    target,
    `owner: Glaroday\nrepo: rendcore-harness\nprovider: github\nreleaseType: release\nupdaterCacheDirName: ${cacheDir}\n`
  )
}

/** electron-builder afterPack: package-content gates run before signing. */
module.exports = async function afterPack(context) {
  const product = context.packager.appInfo.productFilename
  const resourcesDir = context.electronPlatformName === 'darwin' || context.electronPlatformName === 'mas'
    ? path.join(context.appOutDir, `${product}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources')
  const target = { platform: context.electronPlatformName, arch: Arch[context.arch], stage: 'assembled' }
  if (target.platform === 'win32') {
    const { packOfficeWasm } = require('./pack-office-wasm.cjs')
    await packOfficeWasm(context.packager.projectDir, resourcesDir)
  }
  // Signed native files may change later. This embedded descriptor records assembly only.
  writeRuntimeManifest(resourcesDir, runtimeRequirements(context.packager.projectDir, target.platform, target.arch), target)
  verifyAsarUnpack(resourcesDir)
  await verifyPackagedHarness(context)
  await verifyPackagedPptRuntime(context)
  await verifyOfficeRuntime(context)
  writeAppUpdateConfig(context, resourcesDir)
}
