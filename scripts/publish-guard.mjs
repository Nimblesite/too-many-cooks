// [RELEASE-PUBLISH-GUARD] #20: `prepublishOnly` of both npm packages. A folder
// `npm publish` runs it and is refused; release.yml publishes the stamped
// tarball (`npm publish <file>.tgz`), which runs no lifecycle scripts.
const MESSAGE = 'Refusing to publish from a working tree. Packages publish only from .github/workflows/release.yml on a v* tag (docs/specs/release.md).';
const FAILURE_EXIT_CODE = 1;

console.error(MESSAGE);
process.exit(FAILURE_EXIT_CODE);
