import { readFileSync } from 'node:fs';

try {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  if (lock.lockfileVersion !== 3 || lock.name !== packageJson.name || lock.version !== packageJson.version || lock.packages?.['']?.name !== packageJson.name || lock.packages?.['']?.version !== packageJson.version || !lock.packages || typeof lock.packages !== 'object') {
    throw new Error('package metadata does not match package.json or lockfile structure is invalid');
  }
  const rootPackage = lock.packages[''];
  const normalizeBin = (bin) => {
    if (typeof bin === 'string') return { [packageJson.name.split('/').at(-1)]: bin };
    if (!bin) return {};
    return Object.fromEntries(Object.entries(bin).map(([name, path]) => [name, path.replace(/^\.\//, '')]));
  };
  const stableBin = (bin) => Object.fromEntries(Object.entries(bin).sort(([left], [right]) => left.localeCompare(right)));
  if (JSON.stringify(stableBin(normalizeBin(rootPackage.bin))) !== JSON.stringify(stableBin(normalizeBin(packageJson.bin)))) {
    throw new Error('root bin does not match package.json');
  }
  for (const section of ['dependencies', 'optionalDependencies', 'devDependencies', 'peerDependencies']) {
    if (JSON.stringify(rootPackage[section] ?? {}) !== JSON.stringify(packageJson[section] ?? {})) {
      throw new Error(`root ${section} does not match package.json`);
    }
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`invalid package entry: ${path}`);
    if (path && !path.startsWith('node_modules/')) throw new Error(`invalid package path: ${path}`);
    if (path && typeof entry.version !== 'string') throw new Error(`missing package version: ${path}`);
  }
} catch (error) {
  console.error(`package-lock.json is invalid or inconsistent with package.json: ${error.message}`);
  process.exitCode = 1;
}
