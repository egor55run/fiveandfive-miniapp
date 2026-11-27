import { PDFDocument } from 'pdf-lib';
import { fetchDiploma } from '../../../../../site/data';
import { diplomaImage } from '../../../../../site/diploma';

/** /diplom/<токен>/pdf — диплом A4 одной страницей (картинка листа A4 внутри PDF). */
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const d = await fetchDiploma(token);
  if (!d) return new Response('Диплом не найден', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  const png = new Uint8Array(await (await diplomaImage(d, 'a4')).arrayBuffer());
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Диплом финишёра — ${d.name}`);
  pdf.setAuthor('5&5');
  const img = await pdf.embedPng(png);
  const page = pdf.addPage([595.28, 841.89]); // A4, пункты
  page.drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
  const bytes = await pdf.save();
  const inline = new URL(req.url).searchParams.get('download') !== '1';
  return new Response(Buffer.from(bytes), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="5and5-diplom.pdf"`,
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': 'https://web.telegram.org',
    },
  });
}
