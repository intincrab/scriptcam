import { Config } from '@remotion/cli/config';

// The adapter and scriptcam are linked from this repo with file: dependencies.
// Resolving through the links keeps react and remotion coming from this
// project's node_modules instead of being looked up next to the linked folders.
Config.overrideWebpackConfig((config) => ({
  ...config,
  resolve: { ...config.resolve, symlinks: false },
}));
Config.setVideoImageFormat('jpeg');
