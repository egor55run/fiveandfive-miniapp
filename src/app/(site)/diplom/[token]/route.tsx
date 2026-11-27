import { fetchDiploma } from '../../../../site/data';
import { diplomaImage } from '../../../../site/diploma';

/**
 * /diplom/<токен> — PNG 9:16 (для сторис); ?f=a4 — лист A4; ?download=1 —
 * скачать файлом (Telegram downloadFile). PDF — /diplom/<токен>/pdf.
 */
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const d = await fetchDiploma(token);
  if (!d) return new Response('Диплом не найден', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  const q = new URL(req.url).searchParams;
  const a4 = q.get('f') === 'a4';
  return diplomaImage(d, a4 ? 'a4' : 'story', {
    'Cache-Control': 'public, max-age=3600',
    'Access-Control-Allow-Origin': 'https://web.telegram.org',
    ...(q.get('download') === '1' ? { 'Content-Disposition': `attachment; filename="5and5-diplom${a4 ? '-a4' : ''}.png"` } : {}),
  });
}
