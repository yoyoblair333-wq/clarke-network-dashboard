// Staking view reads for the weather report: epoch, selectable set, bans and quarantine, per deployment.
// The same four calls (and ABI fragments) the consensus page makes, applied to both deployments' staking contracts.
import { encodeFunctionData, decodeFunctionResult } from 'viem';
import * as C from '../consensus/core.mjs';
import { DEP_LIST } from '../chooser/core.mjs';

export async function readViews(rpc) {
  const out = {};
  for (const d of DEP_LIST) {
    const call = async (fn, args = []) => decodeFunctionResult({ abi: C.STAKING_ABI, functionName: fn,
      data: await rpc.call('eth_call', [{ to: d.staking, data: encodeFunctionData({ abi: C.STAKING_ABI, functionName: fn, args }) }, 'latest']) });
    const v = { epoch: null, selectable: null, banned: null, quarantined: null, members: [], failed: [] };
    const step = async (name, fn) => { try { await fn(); } catch { v.failed.push(name); } };
    let sel = []; let ban = []; let quar = [];
    await step('epoch', async () => { v.epoch = Number(await call('epoch')); });
    await step('selectableValidators', async () => { sel = (await call('selectableValidators')).map((a) => a.toLowerCase()); v.selectable = sel.length; });
    await step('getAllBannedValidators', async () => { ban = (await call('getAllBannedValidators', [0n, 1000n])).map((b) => b.validator.toLowerCase()); v.banned = ban.length; });
    await step('getValidatorQuarantineList', async () => { quar = (await call('getValidatorQuarantineList')).map((a) => a.toLowerCase()); v.quarantined = quar.length; });
    v.members = [...new Set([...sel, ...ban, ...quar])];
    v.at = Math.floor(Date.now() / 1000);
    out[d.key] = v;
  }
  return out;
}
