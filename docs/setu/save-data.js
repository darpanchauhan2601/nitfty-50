// save-data (POST): {action: save|saveMany|delete, type, data|id}. Returns record OBJECTS (JSON.parse, not text).
// Screenshots are saved as type 'file' records (action 'save'); the old 'upload' action is no longer used.
const TYPES = ['trade','file','strategy','setup','watchlist','watchlistItem','account','accountTxn','dailyNote','risk','settings','importJob'];
const fail = function (http, code, message) { status = http; res = { error: { code: code, message: message } }; };
const parse = function (rows) { return rows.map(function (r) { return JSON.parse(r.data); }); };
const UPSERT = 'ON CONFLICT (type, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), deleted_at = NULL RETURNING data::text AS data';
// Chart screenshots live in their own columns (start_trade_image, end_trade_image), not in the JSON:
// the JSON is saved WITHOUT those keys; then, only for records that SEND a key, that column is set (null clears it).
// A record that doesn't send the key keeps its stored image.
const STRIP = "e - 'start_trade_image' - 'end_trade_image'";
const SET_IMAGES = 'UPDATE tj_records t SET ' +
  "start_trade_image = CASE WHEN jsonb_exists(e, 'start_trade_image') THEN e->>'start_trade_image' ELSE t.start_trade_image END, " +
  "end_trade_image = CASE WHEN jsonb_exists(e, 'end_trade_image') THEN e->>'end_trade_image' ELSE t.end_trade_image END " +
  'FROM jsonb_array_elements($2::jsonb) AS e ' +
  "WHERE t.type = $1 AND t.id = e->>'id' AND (jsonb_exists(e, 'start_trade_image') OR jsonb_exists(e, 'end_trade_image')) RETURNING t.id";
const upsertMany = async function (type, list) {
  const json = JSON.stringify(list);
  const rows = await fd.executeQuery(
    'INSERT INTO tj_records (type, id, data) SELECT $1, e->>\'id\', ' + STRIP + ' FROM jsonb_array_elements($2::jsonb) AS e ' + UPSERT, [type, json]);
  await fd.executeQuery(SET_IMAGES, [type, json]);
  return parse(rows);
};

if (!req || !req.action) {
  fail(400, 'BAD_REQUEST', 'action is required');
} else if (req.action === 'upload') {
  const f = req.data || {};
  if (!f.base64 || !f.fileName) fail(400, 'BAD_REQUEST', 'fileName and base64 are required');
  else {
    // Check fu.uploadBase64's exact signature and bucket config in your Setu version before using this.
    const key = 'trading-journal/' + fu.uuid() + '-' + String(f.fileName).replace(/[^\w.-]+/g, '_');
    const url = await fu.uploadBase64('data:' + f.contentType + ';base64,' + f.base64, key, {});
    res = { url: url, key: key };
  }
} else if (TYPES.indexOf(req.type) < 0) {
  fail(400, 'BAD_TYPE', 'unknown type ' + req.type);
} else if (req.action === 'save') {
  if (!req.data || !req.data.id) fail(400, 'BAD_REQUEST', 'data.id is required');
  else res = (await upsertMany(req.type, [req.data]))[0];
} else if (req.action === 'saveMany') {
  if (!Array.isArray(req.data) || req.data.some(function (d) { return !d || !d.id; })) fail(400, 'BAD_REQUEST', 'data must be an array of records with id');
  else res = await upsertMany(req.type, req.data);
} else if (req.action === 'delete') {
  const rows = await fd.executeQuery(
    'UPDATE tj_records SET deleted_at = now() WHERE type = $1 AND id = $2 AND deleted_at IS NULL RETURNING id', [req.type, String(req.id)]);
  if (!rows.length) fail(404, 'NOT_FOUND', 'record not found');
  else res = { id: req.id, deleted: true };
} else {
  fail(400, 'BAD_ACTION', 'unknown action ' + req.action);
}
