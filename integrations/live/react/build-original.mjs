import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
const cwd=resolve('.workbench/live-react/repo/client');
const cli=resolve(cwd,'node_modules/react-scripts/bin/react-scripts.js');
const result=spawnSync(process.execPath,[cli,'build'],{cwd,stdio:'inherit',env:{...process.env,BUILD_PATH:resolve('.workbench/live-react/cra-build'),GENERATE_SOURCEMAP:'false'}});
process.exitCode=result.status??1;
