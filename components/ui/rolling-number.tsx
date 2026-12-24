import type { CSSProperties } from 'react';
import styles from './rolling-number.module.css';

/** Keep the final value as the only text, even for readers that ignore ARIA. */
export function RollingNumber({ value }: { value: string }) {
  return (
    <span className={styles.number}>
      <span className="sr-only">{value}</span>
      <span key={value} aria-hidden="true" className={styles.reels}>
        {Array.from(value).map((character, index) => {
          if (!/\d/.test(character))
            return <span key={index} data-symbol={character} />;
          const steps = 10 + Number(character);
          return (
            <span className={styles.window} key={index}>
              <span
                className={styles.track}
                style={
                  {
                    '--roll-end': `${-steps}em`,
                    '--roll-delay': `${index * 45}ms`,
                  } as CSSProperties
                }
              />
            </span>
          );
        })}
      </span>
    </span>
  );
}
