-- Ethereum ERC-721 holders at a block, one row per address.
-- Set contract_address to the unquoted 0x contract (Text), snapshot_block to a
-- finalized block (Number) and first_month to the first day of the deployment
-- month or earlier (Text, YYYY-MM-01). A late start silently drops balances.
-- Requires full standard Transfer history. Verify totals and sample owners.
-- Sample CSV and checks: https://walletlink.social/blog/nft-collection-wallet-identity-guide
WITH directions (delta) AS (VALUES (1), (-1)),
changes AS (
  SELECT CASE WHEN d.delta = 1 THEN t."to" ELSE t."from" END AS holder_address,
         d.delta
  FROM nft.transfers AS t
  CROSS JOIN directions AS d
  WHERE t.blockchain = 'ethereum'
    AND t.block_month >= DATE '{{first_month}}'
    AND t.contract_address = {{contract_address}}
    AND t.block_number <= {{snapshot_block}}
    AND lower(replace(t.token_standard, '-', '')) = 'erc721'
)
SELECT holder_address, sum(delta) AS nft_count
FROM changes
WHERE holder_address <> 0x0000000000000000000000000000000000000000
GROUP BY holder_address
HAVING sum(delta) > 0
ORDER BY nft_count DESC, holder_address
