import { renderShareCard } from '@/lib/render-share-card';
import { shareImage, shareSize } from '@/lib/share-cards';

export const alt = shareImage('home').alt;
export const size = shareSize;
export const contentType = 'image/png';

export default function OGImage() {
  return renderShareCard('home');
}
