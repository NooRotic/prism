// The cast lab (see README.md): uploads site/ to PRISM/casting/lab (https://prism-cast.nooroticx.tv/lab/) with the history
// server's own SFTP code and pinned host key. It never touches the TV page (/tv/) or the help page (/).
// Run from the repo root: node tools/cast-lab/upload.mjs        (lists what is in lab/ now, uploads nothing)
//                         node tools/cast-lab/upload.mjs --go   (uploads index.html and sender.html)
import { existsSync, readFileSync } from 'node:fs'
import { Client } from 'ssh2'
import { hostKeyMatches, passwordFrom, sftpUpload, validateConfig } from '../../server/tools/lib/historyDeploy.mjs'

const REMOTE = 'PRISM/casting/lab'
const FILES = ['index.html', 'sender.html']
const config = JSON.parse(readFileSync('server/deploy.config.json', 'utf8'))
validateConfig(config)
const { host, user, port = 22, hostKeySha256: hostKeys } = config.ssh
const password = passwordFrom(process.env, existsSync('.env') ? readFileSync('.env', 'utf8') : '')
if (!password) throw new Error('IONOS_SSH_PASSWORD is not set')

const conn = new Client()
await new Promise((res, rej) => {
  conn.once('ready', res).once('error', (e) => rej(new Error(`SSH failed: ${e.level ?? ''} ${e.message}`)))
  conn.connect({ host, port, username: user, password, readyTimeout: 30000, hostVerifier: (k) => hostKeyMatches(k, hostKeys) })
})
const list = await new Promise((res) =>
  conn.sftp((e, s) => (e ? res([`(sftp failed: ${e.message})`]) : s.readdir(REMOTE, (er, l) => res(er ? ['(no lab folder yet)'] : l.map((f) => f.filename))))),
)
conn.end()
console.log(`${REMOTE} now holds:`, list.length ? list.join(', ') : '(empty)')

if (process.argv.includes('--go')) {
  await sftpUpload({ host, port, user, password, hostKeys, baseDir: 'tools/cast-lab/site', plan: { dirs: [REMOTE], files: FILES.map((f) => ({ local: f, remote: `${REMOTE}/${f}` })) } })
  console.log(`UPLOADED ${FILES.length} files to ${REMOTE}`)
} else {
  console.log(`DRY RUN: would upload ${FILES.join(', ')} to ${REMOTE}. Pass --go to upload.`)
}
