import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { OG, OG_FONT_FAMILY } from './og-fonts';
import { cards, shareSize, type ShareCard } from './share-cards';

// All routes calling this are static. No remote images, runtime font requests
// or database connection are needed to render the full set during a build.
export async function renderShareCard(key: ShareCard) {
  const card = cards[key];
  const root = join(process.cwd(), 'public');
  const [icon, ...fonts] = await Promise.all([
    readFile(join(root, 'icon.png')),
    ...(['extraleicht', 'buch', 'halbfett'] as const).map(
      async (face, index) => ({
        name: OG_FONT_FAMILY,
        weight: ([200, 400, 600] as const)[index],
        style: 'normal' as const,
        data: await readFile(join(root, 'fonts', 'soehne-' + face + '.ttf')),
      })
    ),
  ]);

  return new ImageResponse(
    <div
      style={{
        background: OG.groundGradient,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '60px 68px',
        fontFamily: OG_FONT_FAMILY,
        color: OG.text,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            fontSize: 39,
            fontWeight: 600,
            letterSpacing: '-0.025em',
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={'data:image/png;base64,' + icon.toString('base64')}
            width={54}
            height={54}
            style={{ marginRight: 14 }}
            alt=""
          />
          <span style={{ color: OG.brand }}>walletlink</span>
          <span style={{ color: OG.textMuted }}>.social</span>
        </div>
        <span
          style={{
            fontSize: 20,
            letterSpacing: '0.13em',
            textTransform: 'uppercase',
            color: OG.textMuted,
          }}
        >
          {card.topic}
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            display: 'flex',
            fontSize: 80,
            lineHeight: 1.08,
            fontWeight: 200,
            letterSpacing: '-0.04em',
          }}
        >
          {card.lead}&nbsp;
          <span style={{ fontWeight: 600 }}>{card.emphasis}</span>
        </div>
        <div
          style={{
            fontSize: 32,
            lineHeight: 1.32,
            color: OG.textMuted,
            marginTop: 18,
            maxWidth: 840,
          }}
        >
          {card.description}
        </div>
      </div>
      <div
        style={{
          display: 'flex',
          borderTop: '1px solid ' + OG.textMuted,
          paddingTop: 26,
        }}
      >
        {card.facts.map(([value, label, confirmed], index) => (
          <div
            key={label}
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: '33.33%',
              paddingLeft: index ? 40 : 0,
              borderLeft: index ? '1px solid ' + OG.textMuted : 'none',
            }}
          >
            <span
              style={{
                fontSize: 54,
                fontWeight: 600,
                letterSpacing: '-0.03em',
                lineHeight: 1.08,
                color: confirmed ? OG.attested : OG.text,
              }}
            >
              {value}
            </span>
            <span style={{ fontSize: 24, color: OG.textMuted, marginTop: 6 }}>
              {label}
            </span>
          </div>
        ))}
      </div>
    </div>,
    { ...shareSize, fonts }
  );
}
