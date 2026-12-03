import { ImageResponse } from 'next/og';
import { createClient } from '@supabase/supabase-js';
import { LOCKUP_WHITE } from '@/lib/brand';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

const INK = '#121212';
const PAPER = '#f8f6f1';
const TEAL = '#1f9e8e';
const TEAL_LIGHT = '#3fc2b0';
const MUTED = '#c9c6bf';
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function loadFont(weight: number) {
  try {
    const css = await (
      await fetch('https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@' + weight, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1' },
        cache: 'force-cache',
      })
    ).text();
    const url = css.match(/src: url\(([^)]+)\) format\('(truetype|opentype)'\)/)?.[1];
    if (!url) return null;
    return await (await fetch(url, { cache: 'force-cache' })).arrayBuffer();
  } catch {
    return null;
  }
}

type Img = { src: string; w: number; h: number };

function pngSize(b: Buffer): [number, number] | null {
  return b.length > 24 ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null;
}

function jpgSize(b: Buffer): [number, number] | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1];
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

function svgSize(text: string): [number, number] | null {
  const vb = text.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  return vb ? [parseFloat(vb[1]), parseFloat(vb[2])] : null;
}

/**
 * Download an image ourselves and hand the renderer a data URL (plus its size). The card renderer
 * only reads JPEG, PNG and SVG, and a remote file that fails to load used to leave a blank hole in
 * the card. Anything unreadable returns null so the layout can fall back cleanly.
 */
async function fetchImage(src: string, allowSvg: boolean): Promise<Img | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    let origin = '';
    try {
      origin = new URL(src).origin + '/';
    } catch {}
    const res = await fetch(src, {
      signal: ctrl.signal,
      cache: 'no-store',
      headers: { 'User-Agent': BROWSER_UA, Accept: 'image/jpeg,image/png,image/svg+xml,*/*;q=0.5', ...(origin ? { Referer: origin } : {}) },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 200 || buf.length > 8000000) return null;
    const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (jpg || png) {
      const dim = (jpg ? jpgSize(buf) : pngSize(buf)) ?? [1200, 627];
      return { src: 'data:' + (jpg ? 'image/jpeg' : 'image/png') + ';base64,' + buf.toString('base64'), w: dim[0] || 1200, h: dim[1] || 627 };
    }
    if (allowSvg) {
      const text = buf.toString('utf8', 0, Math.min(buf.length, 4000));
      const head = text.toLowerCase();
      if (head.includes('<svg') || head.includes('<?xml')) {
        const dim = svgSize(text) ?? [300, 100];
        return { src: 'data:image/svg+xml;base64,' + buf.toString('base64'), w: dim[0] || 300, h: dim[1] || 100 };
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveLogo(src: string | null | undefined): Promise<Img | null> {
  if (!src) return null;
  const s = src.trim();
  if (/^data:image\/(png|jpe?g|svg\+xml)/.test(s)) return { src: s, w: 300, h: 100 };
  if (/^https:\/\//.test(s)) return fetchImage(s, true);
  return null;
}

/** First photo in the partner's list that actually downloads as a JPEG or PNG. */
async function resolvePhoto(list: string | null | undefined): Promise<Img | null> {
  const urls = (list ?? '')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => /^https:\/\//.test(s))
    .slice(0, 4);
  const results = await Promise.all(urls.map((u) => fetchImage(u, false)));
  return results.find(Boolean) ?? null;
}

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
    global: { fetch: (u: any, o: any) => fetch(u, { ...o, cache: 'no-store' }) },
  });
  const { data } = await supabase.rpc('linkedin_card', { p_id: params.id });
  const c: any = ((data as any[]) ?? [])[0] ?? {};
  const headline: string = c.headline || 'Better benefits. Healthier teams.';
  const isPartner = !!c.partner_name;
  const eyebrow = isPartner ? 'Partner spotlight' : 'For employers';
  const size = headline.length > 56 ? 54 : headline.length > 40 ? 62 : headline.length > 26 ? 72 : 84;
  const footLeft = isPartner && c.neighbourhood ? c.neighbourhood : 'Local wellness for Toronto teams';

  const [logo, photo, light, medium] = await Promise.all([resolveLogo(c.logo_url), resolvePhoto(c.photos), loadFont(300), loadFont(500)]);
  const fonts: any[] = [];
  if (light) fonts.push({ name: 'Hanken', data: light, weight: 300, style: 'normal' });
  if (medium) fonts.push({ name: 'Hanken', data: medium, weight: 500, style: 'normal' });
  const ff = fonts.length ? { fontFamily: 'Hanken' } : {};

  const lockupEl = (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={LOCKUP_WHITE} alt="" width={120} height={109} style={{ width: 120, height: 109, objectFit: 'contain' }} />
  );

  const eyebrowEl = (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <div style={{ display: 'flex', width: 40, height: 3, background: TEAL, marginRight: 16 }} />
      <div style={{ display: 'flex', fontSize: 20, fontWeight: 500, letterSpacing: 5, color: TEAL_LIGHT, textTransform: 'uppercase' }}>{eyebrow}</div>
    </div>
  );

  const headlineBlock = (maxWidth: number) => (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {eyebrowEl}
      <div style={{ display: 'flex', height: 22 }} />
      <div style={{ display: 'flex', maxWidth, fontSize: size, fontWeight: 300, lineHeight: 1.08, letterSpacing: -1.5, color: PAPER }}>{headline}</div>
    </div>
  );

  const footerEl = (rule: string, leftMax: number) => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid ' + rule, paddingTop: 22 }}>
      <div style={{ display: 'flex', maxWidth: leftMax, marginRight: 24, fontSize: 22, color: MUTED }}>{footLeft}</div>
      <div style={{ display: 'flex', flexShrink: 0, fontSize: 22, fontWeight: 500, color: PAPER }}>fortitudeclub.ca</div>
    </div>
  );

  const tealBar = <div style={{ position: 'absolute', left: 0, bottom: 0, width: 1200, height: 8, display: 'flex', background: TEAL }} />;

  // The partner tile hugs the logo's own proportions instead of leaving a wide empty box.
  const tileH = 52;
  const tileW = logo ? Math.max(52, Math.min(260, Math.round(tileH * (logo.w / logo.h)))) : 0;

  const layout = (): JSX.Element => {
    // 1) Partner with a usable photo: full-bleed photography, co-brand logo tile top right.
    if (photo) {
      return (
        <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', background: INK, ...ff }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.src} alt="" width={1200} height={627} style={{ position: 'absolute', left: 0, top: 0, width: 1200, height: 627, objectFit: 'cover' }} />
          <div style={{ position: 'absolute', left: 0, top: 0, width: 1200, height: 627, display: 'flex', backgroundImage: 'linear-gradient(90deg, rgba(18,18,18,0.95) 0%, rgba(18,18,18,0.86) 40%, rgba(18,18,18,0.3) 75%, rgba(18,18,18,0.12) 100%)' }} />
          <div style={{ position: 'absolute', left: 0, top: 0, width: 1200, height: 627, display: 'flex', backgroundImage: 'linear-gradient(180deg, rgba(18,18,18,0.5) 0%, rgba(18,18,18,0) 30%, rgba(18,18,18,0) 62%, rgba(18,18,18,0.75) 100%)' }} />
          <div style={{ position: 'absolute', left: 0, top: 0, width: 1200, height: 627, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '52px 64px 44px 64px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
              {lockupEl}
              {logo ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ffffff', padding: '14px 24px', borderRadius: 10, boxShadow: '0 6px 24px rgba(0,0,0,0.35)' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={logo.src} alt="" width={tileW} height={tileH} style={{ width: tileW, height: tileH, objectFit: 'contain' }} />
                </div>
              ) : (
                <div style={{ display: 'flex' }} />
              )}
            </div>
            {headlineBlock(700)}
            {footerEl('rgba(255,255,255,0.28)', 720)}
          </div>
          {tealBar}
        </div>
      );
    }

    // 2) Partner without a usable photo: dark text column + clean white logo panel.
    if (isPartner) {
      return (
        <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', background: INK, ...ff }}>
          <div style={{ width: 720, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '52px 56px 44px 64px' }}>
            {lockupEl}
            {headlineBlock(600)}
            {footerEl('#3a3a3a', 380)}
          </div>
          <div style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#ffffff' }}>
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo.src} alt="" width={340} height={120} style={{ width: 340, height: 120, objectFit: 'contain' }} />
            ) : (
              <div style={{ display: 'flex', fontSize: 44, fontWeight: 300, color: INK, textAlign: 'center', padding: '0 40px' }}>{c.partner_name}</div>
            )}
            <div style={{ display: 'flex', width: 40, height: 3, background: TEAL, marginTop: 40 }} />
            <div style={{ display: 'flex', marginTop: 20, fontSize: 18, fontWeight: 500, letterSpacing: 4, color: '#7a7872', textTransform: 'uppercase' }}>Fortitude Club partner</div>
          </div>
          {tealBar}
        </div>
      );
    }

    // 3) Brand post: full dark card with a large watermark of the Fortitude mark.
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', background: INK, ...ff }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOCKUP_WHITE} alt="" width={460} height={418} style={{ position: 'absolute', right: 70, top: 36, width: 460, height: 418, objectFit: 'contain', opacity: 0.06 }} />
        <div style={{ position: 'absolute', left: 0, top: 0, width: 1200, height: 627, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '52px 64px 44px 64px' }}>
          {lockupEl}
          {headlineBlock(860)}
          {footerEl('#3a3a3a', 720)}
        </div>
        {tealBar}
      </div>
    );
  };

  return new ImageResponse(layout(), {
    width: 1200,
    height: 627,
    fonts: fonts.length ? fonts : undefined,
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
