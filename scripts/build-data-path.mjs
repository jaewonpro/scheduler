import { resolve } from 'node:path'

function outputDirectories(root, build) {
  const outputs = [build.rolldownOptions.output ?? {}].flat()
  return new Set(outputs.map(output => resolve(root, output.dir || build.outDir)))
}

export function clientOutputDirectories(config) {
  return outputDirectories(config.root, config.environments.client.build)
}
