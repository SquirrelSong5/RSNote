import { join } from 'node:path';
import { homedir } from 'node:os';
import { communityServer } from './server.ts';

const port = Number(process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('端口无效');
const dir = process.env.RSNOTE_COMMUNITY_DIR || join(homedir(), '.rsnote-community');
communityServer(dir, process.env.RSNOTE_COMMUNITY_TOKEN).listen(port, '127.0.0.1', () => {
  console.log('RSNote · http://127.0.0.1:' + port);
});
