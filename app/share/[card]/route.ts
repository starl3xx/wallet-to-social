import { renderShareCard } from '@/lib/render-share-card';
import { cards, type ShareCard } from '@/lib/share-cards';

export const dynamic = 'force-static';
export const dynamicParams = false;

const keys = (Object.keys(cards) as ShareCard[]).filter(
  (key) => key !== 'home'
);

export function generateStaticParams() {
  return keys.map((key) => ({ card: key + '.png' }));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ card: string }> }
) {
  const { card } = await params;
  const key = keys.find((name) => card === name + '.png');
  return key ? renderShareCard(key) : new Response(null, { status: 404 });
}
