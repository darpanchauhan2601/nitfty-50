// get-data (POST, also works as GET): ?type=<type>[&id=<id>]  (or the same fields in the JSON body)
// Returns an ARRAY of record OBJECTS (JSON.parse each row; don't return the text).
// With ?id= the chart screenshot columns (start_trade_image, end_trade_image) are added to the record;
// lists never include them, so they stay small.
const TYPES = ['trade','file','strategy','setup','watchlist','watchlistItem','account','accountTxn','dailyNote','risk','settings','importJob'];
const t = (query && query.type) || (req && req.type);
const id = (query && query.id) || (req && req.id);
if (TYPES.indexOf(t) < 0) {
  status = 400; res = { error: { code: 'BAD_TYPE', message: 'unknown or missing type ' + t } };
} else {
  const rows = id
    ? await fd.executeQuery('SELECT data::text AS data, start_trade_image, end_trade_image FROM tj_records WHERE type = $1 AND id = $2 AND deleted_at IS NULL', [t, String(id)])
    : await fd.executeQuery('SELECT data::text AS data FROM tj_records WHERE type = $1 AND deleted_at IS NULL ORDER BY created_at', [t]);
  res = rows.map(function (r) {
    const o = JSON.parse(r.data);
    if (r.start_trade_image) o.start_trade_image = r.start_trade_image;
    if (r.end_trade_image) o.end_trade_image = r.end_trade_image;
    return o;
  });
}
