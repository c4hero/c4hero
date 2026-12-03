import type { ManifestReader } from '../types'
import { packageJsonReader, pnpmWorkspaceReader } from './node'
import { goModReader, goWorkReader } from './go'
import { cargoReader } from './rust'
import { pyprojectReader, requirementsReader } from './python'
import { pomReader, gradleReader, gradleSettingsReader } from './java'
import { csprojReader } from './dotnet'
import { dockerfileReader, composeReader } from './docker'

/** Every manifest kind the scan reads. To add one, write a ManifestReader
 *  (file-name match + text → facts) and list it here. */
export const MANIFEST_READERS: readonly ManifestReader[] = [
  packageJsonReader,
  pnpmWorkspaceReader,
  goModReader,
  goWorkReader,
  cargoReader,
  pyprojectReader,
  requirementsReader,
  pomReader,
  gradleReader,
  gradleSettingsReader,
  csprojReader,
  dockerfileReader,
  composeReader,
]
