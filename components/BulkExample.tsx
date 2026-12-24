import { Eyebrow } from '@/components/ui/eyebrow';

export function BulkExample() {
  return (
    <section
      aria-label="Example lookup results"
      className="flex min-w-0 flex-col justify-center gap-3"
    >
      <Eyebrow as="h2">Sample results</Eyebrow>
      <table className="w-full text-left text-sm tabular-nums">
        <caption className="sr-only">
          Three fictional wallets and their match costs
        </caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="pb-2 font-medium">
              Wallet
            </th>
            <th scope="col" className="pb-2 font-medium">
              Result
            </th>
            <th scope="col" className="pb-2 text-right font-medium">
              Credits
            </th>
          </tr>
        </thead>
        <tbody>
          {[
            ['0x00…a1', 'X · @example', 1],
            ['0x00…a2', 'ENS only', 0],
            ['0x00…a3', 'No identity', 0],
          ].map(([wallet, result, credits]) => (
            <tr key={wallet} className="border-t border-border">
              <th
                scope="row"
                className="py-2 font-mono text-xs font-normal text-muted-foreground"
              >
                {wallet}
              </th>
              <td className="py-2">{result}</td>
              <td className="py-2 text-right font-medium">{credits}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-sm text-muted-foreground">
        In this example, the owner listed @example in an ENS record. A wallet
        with X or Farcaster costs one credit, even if it has both.
      </p>
    </section>
  );
}
