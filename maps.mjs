const googleDomains = new Set(('com ca co.uk com.au co.nz de fr it es nl be ch at ie dk se no fi pl cz pt gr co.jp co.kr co.in com.sg com.br com.mx com.ar co.za').split(' ').map(suffix => 'google.' + suffix));

function parseMapsUrl(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error('Enter a valid Google Maps link.'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port || input.length > 4096) {
    throw new Error('Use a secure Google Maps link.');
  }
  const domain = host.replace(/^(?:www|maps)\./, '');
  const googleMaps = googleDomains.has(domain) &&
    (host.startsWith('maps.') || /^\/maps(?:\/|$)/.test(url.pathname));
  const short = host === 'maps.app.goo.gl' || (host === 'goo.gl' && /^\/maps\//.test(url.pathname));
  if (!googleMaps && !short) throw new Error('Use a link from Google Maps.');
  return {url, short};
}

function extract(url) {
  const place = url.pathname.match(/\/maps\/place\/([^/]+)/);
  let label = place?.[1];
  if (label) {
    try { label = decodeURIComponent(label.replace(/\+/g, ' ')); } catch { return ''; }
  } else {
    label = url.searchParams.get('query') || url.searchParams.get('q') || '';
  }
  label = label.trim();
  if (!label || /^[@!]|^loc:|^place_id:|^[-+]?\d+(?:\.\d+)?\s*,\s*[-+]?\d+(?:\.\d+)?(?:$|[,\s])/i.test(label)) return '';
  return label.slice(0, 250);
}

export function previewMapLocation(location, mapUrl) {
  const parsed = mapUrl ? parseMapsUrl(mapUrl) : null;
  return location?.trim() || (parsed && (extract(parsed.url) || 'View on Google Maps')) || '';
}

export async function resolveMapLocation(location, mapUrl, fetchImpl = fetch) {
  if (!mapUrl) return {mapUrl: '', locationLabel: location?.trim() || ''};
  const parsed = parseMapsUrl(mapUrl);
  const fallback = {mapUrl: parsed.url.href, locationLabel: previewMapLocation(location, mapUrl)};
  if (!parsed.short || location?.trim()) return fallback;
  let current = parsed;
  try {
    const signal = AbortSignal.timeout(3500);
    for (let hops = 0; hops < 4 && current.short; hops++) {
      const response = await fetchImpl(current.url.href, {method: 'GET', redirect: 'manual', signal});
      const next = response.headers.get('Location');
      await response.body?.cancel();
      if (response.status < 300 || response.status >= 400 || !next) break;
      current = parseMapsUrl(new URL(next, current.url).href);
    }
    if (!current.short) return {mapUrl: parsed.url.href, locationLabel: extract(current.url) || fallback.locationLabel};
  } catch {
    // Keep a recognized short link usable when Google cannot provide a named destination.
  }
  return fallback;
}
