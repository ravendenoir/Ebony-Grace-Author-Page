const crypto = require('crypto');

// Ebony Grace's own Mailchimp audience, on Ebony's own Netlify project.
// Raven's and Regina's audiences are separate; never write Ebony's readers there.
const AUDIENCE_ID = 'daffa55dfb';
const TAG = 'EbonyGrace';

// ebonygraceauthor.com runs on GitHub Pages, so the signup form calls this
// function across sites. Only Ebony's own pages may call it.
const ALLOWED = [
  'https://ebonygraceauthor.com',
  'https://www.ebonygraceauthor.com',
  'https://ebony-grace.netlify.app'
];

function readBody(event) {
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64').toString('utf8')
    : (event.body || '');
  const type = ((event.headers && (event.headers['content-type'] || event.headers['Content-Type'])) || '');
  if (type.includes('application/json')) {
    try { return JSON.parse(raw) || {}; } catch { return {}; }
  }
  const p = new URLSearchParams(raw);
  return { email: p.get('email'), name: p.get('name') };
}

async function subscribe(event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const body = readBody(event);
  const email = String(body.email || '').trim().toLowerCase();
  const name = String(body.name || '').trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { statusCode: 400, body: JSON.stringify({ error: 'A valid email is required' }) };
  }

  const [firstName, ...rest] = name.split(/\s+/);
  const lastName = rest.join(' ');

  // An Ebony-specific key wins if one is set; the data center is the part of
  // the key after the dash.
  const apiKey = process.env.MAILCHIMP_EBONYGRACE_API_KEY || process.env.MAILCHIMP_API_KEY;
  if (!apiKey) {
    console.error('No Mailchimp API key configured');
    return { statusCode: 500, body: JSON.stringify({ error: 'Server configuration error' }) };
  }
  const dc = (apiKey.split('-')[1]) || 'us19';
  const authHeader = 'Basic ' + Buffer.from('anystring:' + apiKey).toString('base64');
  const baseUrl = `https://${dc}.api.mailchimp.com/3.0/lists/${AUDIENCE_ID}`;
  const hash = crypto.createHash('md5').update(email).digest('hex');

  // Look the member up first. An archived contact has to be given an explicit
  // status to come back; someone who unsubscribed on purpose must not be
  // resubscribed behind their back.
  let state = 'missing';
  try {
    const look = await fetch(`${baseUrl}/members/${hash}`, { headers: { Authorization: authHeader } });
    if (look.ok) {
      const m = await look.json();
      state = m.status === 'archived' || m.unsubscribe_reason === 'archived' ? 'archived' : (m.status || 'missing');
    } else if (look.status !== 404) {
      console.warn('Mailchimp lookup returned', look.status);
    }
  } catch (err) {
    console.warn('Mailchimp lookup failed:', err.message);
  }

  const optedOut = state === 'unsubscribed' || state === 'cleaned';
  const needsStatus = state === 'missing' || state === 'archived';

  const names = { FNAME: firstName || '', LNAME: lastName || '' };
  const upsert = (mergeFields) => {
    const payload = { email_address: email, merge_fields: mergeFields };
    if (needsStatus) payload.status = 'subscribed';       // creates and un-archives
    else if (!optedOut) payload.status_if_new = 'subscribed';
    return fetch(`${baseUrl}/members/${hash}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify(payload)
    });
  };

  let mc = await upsert({ ...names, SOURCE: 'Author Page' });
  let data = await mc.json();

  // If the audience has no SOURCE field, still subscribe the reader.
  const sourceRejected = (data.errors || []).some((e) => e.field === 'SOURCE') || /\bSOURCE\b/.test(data.detail || '');
  if (!mc.ok && sourceRejected) {
    console.warn('Mailchimp: no SOURCE field on this audience, subscribing without it');
    mc = await upsert(names);
    data = await mc.json();
  }

  if (!mc.ok) {
    console.error('Mailchimp upsert error:', JSON.stringify(data));
    return { statusCode: 500, body: JSON.stringify({ error: data.detail || data.title || 'Subscription failed' }) };
  }

  console.log('Mailchimp upsert success for', email, '— status:', data.status);

  // Tag as EbonyGrace only, matching the tag her Askli form uses.
  try {
    const tagRes = await fetch(`${baseUrl}/members/${hash}/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({ tags: [{ name: TAG, status: 'active' }] })
    });
    if (!tagRes.ok) console.error('Mailchimp tag error:', JSON.stringify(await tagRes.json()));
  } catch (err) {
    console.error('Mailchimp tag request failed:', err.message);
  }

  // A reader who unsubscribed earlier gets the chapter but not a silent resubscribe.
  return { statusCode: 200, body: JSON.stringify({ success: true, resubscribed: !optedOut }) };
}

exports.handler = async (event) => {
  const origin = (event.headers && (event.headers.origin || event.headers.Origin)) || '';
  const cors = {
    'Access-Control-Allow-Origin': ALLOWED.includes(origin) ? origin : ALLOWED[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin'
  };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
  const res = await subscribe(event);
  return { ...res, headers: { ...(res.headers || {}), ...cors } };
};
