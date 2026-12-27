// Endpoint and credentials stay scoped to the GHN staging account.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import dotenv from 'dotenv';

if (
  process.env.RUN_GHN_SANDBOX_SMOKE !== '1' ||
  process.env.NODE_ENV === 'production'
) {
  throw new Error('Explicit GHN sandbox opt-in is required.');
}
const env = dotenv.parse(await readFile('../infra/.local/ghn-sandbox.env'));
const {
  GHN_TOKEN: token,
  GHN_SHOP_ID: shop,
  GHN_TEST_ADDRESS: address,
  GHN_TEST_PROVINCE: province,
  GHN_TEST_WARD: ward,
  GHN_TEST_PHONE: phone,
} = env;
if (
  !token ||
  !/^[1-9][0-9]{0,12}$/.test(shop ?? '') ||
  !address ||
  !province ||
  !ward ||
  !/^0[0-9]{9}$/.test(phone ?? '')
) {
  throw new Error(
    'Configure the staging shop and complete test delivery address.',
  );
}
const origin = 'https://dev-online-gateway.ghn.vn/shiip/public-api/v2';
const reference = 'RF-SANDBOX-' + randomUUID();
const payload = {
  client_order_code: reference,
  to_name: 'Rigforce staging',
  to_phone: phone,
  to_address: address,
  to_province_name: province,
  to_ward_name: ward,
  is_new_to_address: true,
  weight: 350,
  length: 20,
  width: 15,
  height: 10,
  service_type_id: 2,
  payment_type_id: 1,
  required_note: 'KHONGCHOXEMHANG',
  cod_amount: 100000,
  content: 'Rigforce sandbox parcel',
};
const createCandidates = new Set();
let checkpoint = 'create';
async function request(endpoint, params) {
  const response = await fetch(origin + '/' + endpoint, {
    method: params ? 'POST' : 'GET',
    headers: { Token: token, ShopId: shop, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    ...(params ? { body: JSON.stringify(params) } : {}),
  });
  const result = await response.json();
  if (!response.ok || result.code !== 200 || !result.data) {
    const reason = /^[A-Z_]{3,64}$/.test(result.code_message ?? '')
      ? result.code_message
      : 'GHN_ERROR';
    const error = Error('GHN response');
    error.httpStatus = response.status;
    error.providerCode = reason;
    throw error;
  }
  return result.data;
}
const track = /^[A-Z0-9]{3,40}$/i;
const identifyWaybill = (data) => {
  if (
    !track.test(data.order_code ?? '') ||
    data.client_order_code !== reference
  )
    throw new Error('Waybill identity differs from the fixture.');
  return data.order_code;
};
const getByReference = () =>
  request(
    'shipping-order/detail-by-client-code?client_order_code=' +
      encodeURIComponent(reference),
  );
const getByCode = (code) =>
  request('shipping-order/detail?order_code=' + encodeURIComponent(code));
try {
  const result = await request('shipping-order/create', payload);
  if (track.test(result.order_code ?? ''))
    createCandidates.add(result.order_code);
  checkpoint = 'retrieve and verify';
  const details = await getByReference();
  const code = identifyWaybill(details);
  if (result.order_code !== code)
    throw new Error('Create response does not match the verified parcel.');
  if (details.cod_amount !== payload.cod_amount)
    throw new Error('Waybill COD differs from the fixture.');
  checkpoint = 'repeat create';
  const same = await request('shipping-order/create', payload);
  if (track.test(same.order_code ?? '')) createCandidates.add(same.order_code);
  if (same.order_code !== code) throw new Error('Duplicate waybill.');
  console.log(
    JSON.stringify({
      mode: 'TEST',
      created: true,
      retrieved: true,
      clientOrderCode: reference,
      waybillCode: code,
      codVnd: payload.cod_amount,
      idempotent: true,
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      checkpoint,
      type: error.name,
      status: error.httpStatus,
      providerCode: error.providerCode,
    }),
  );
  process.exitCode = 1;
} finally {
  try {
    await cancelWaybills();
    console.log(JSON.stringify({ sandboxWaybillCancelled: true }));
  } catch (error) {
    console.error(
      JSON.stringify({
        checkpoint: 'confirm cancellation',
        clientOrderCode: reference,
        waybillCodes: [...createCandidates],
        status: error.httpStatus,
        providerCode: error.providerCode,
      }),
    );
    process.exitCode = 1;
  }
}

async function cancelWaybills() {
  const verified = new Map();
  let lookupFailure;
  try {
    const details = await getByReference();
    verified.set(identifyWaybill(details), details);
  } catch (error) {
    lookupFailure = error;
  }
  for (const candidate of createCandidates) {
    if (verified.has(candidate)) continue;
    try {
      const details = await getByCode(candidate);
      if (identifyWaybill(details) !== candidate)
        throw new Error('Waybill code differs from the create response.');
      verified.set(candidate, details);
    } catch (error) {
      lookupFailure = error;
    }
  }
  if (!verified.size) throw lookupFailure ?? new Error('No waybill confirmed.');
  const pending = [...verified].filter(
    ([, details]) => details.status !== 'cancel',
  );
  if (pending.length) {
    await request('switch-status/cancel', {
      order_codes: pending.map(([code]) => code),
      reason_code: 'GHN-CANCEL-OTHER',
      reason: 'Rigforce sandbox cleanup',
    });
  }
  for (const [code] of pending) {
    for (let tries = 0; ; tries++) {
      const details = await getByCode(code);
      if (
        details.order_code === code &&
        details.status === 'cancel' &&
        (details.client_order_code === reference ||
          (!details.client_order_code && String(details.shop_id) === shop))
      )
        break;
      if (tries === 3) throw new Error('Cancellation was not confirmed.');
      await delay(1000);
    }
  }
  if ([...createCandidates].some((code) => !verified.has(code)))
    throw lookupFailure;
}
