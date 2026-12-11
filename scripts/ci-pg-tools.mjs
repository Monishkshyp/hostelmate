// PostgreSQL 17 tools from the disposable service container; never use the running application's DB.
import fs from 'node:fs';
import path from 'node:path';
const container=process.env.TEST_POSTGRES_CONTAINER,root=process.env.RUNNER_TEMP;
if(process.env.GITHUB_ACTIONS!=='true'||!container||!/^[-_a-zA-Z0-9]+$/.test(container)||!root)throw new Error('Disposable CI service required');
const dir=path.join(root,'hostelmate-pg-tools');fs.mkdirSync(dir,{mode:0o700});
for(const tool of ['pg_dump','pg_restore'])fs.writeFileSync(path.join(dir,tool),`#!/usr/bin/env bash
set -euo pipefail
exec docker exec -i -e PGHOST=127.0.0.1 -e PGPORT=5432 -e PGDATABASE -e PGUSER -e PGPASSWORD -e PGSSLMODE -e PGOPTIONS "$TEST_POSTGRES_CONTAINER" ${tool} "$@"
`,{mode:0o700});
fs.appendFileSync(process.env.GITHUB_PATH,dir+'\n');
