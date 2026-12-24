import type { HeadlessTestingSessionHandle } from '../../weapp-vite/mpcore/packages/simulator/src/testing/index'
import type { HeadlessTestingLaunchOptions } from '../../weapp-vite/mpcore/packages/simulator/src/testing/launch'
import { launch as launchHeadlessSession } from '../../weapp-vite/mpcore/packages/simulator/src/testing/launch'

export interface HeadlessAutomatorLaunchOptions {
  projectPath: string
  configureSession?: HeadlessTestingLaunchOptions['configureSession']
  compiledTemplatePaths?: HeadlessTestingLaunchOptions['compiledTemplatePaths']
  onSessionCreated?: (session: HeadlessTestingSessionHandle) => void | Promise<void>
}

export async function launchHeadlessAutomator(options: HeadlessAutomatorLaunchOptions) {
  return await launchHeadlessSession({
    configureSession: options.configureSession,
    compiledTemplatePaths: options.compiledTemplatePaths,
    projectPath: options.projectPath,
    onSessionCreated: options.onSessionCreated,
  })
}
