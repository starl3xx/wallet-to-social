# Estimate a wallet list before spending matches

Start with a [synthetic CSV](sample.csv). Check the file offline, then use a
free estimate to decide whether to look up the profiles. Python handles the
CSV. The [Postman collection](walletlink.postman_collection.json) also works
on its own with the same ten addresses.

## 1. Check the CSV offline

Open a terminal in this folder with Python 3.10 or later. No packages or API
key are needed.

```sh
python3 estimate.py sample.csv
python3 estimate.py sample.csv --write-json wallets.json
```

Expect **12 rows, 10 distinct wallets and 2 duplicates**. Open `wallets.json`.
It contains just the `wallets` array. The command refuses to overwrite a file.
You can also open the [bulk API guide](https://walletlink.social/wallet-to-social-api)
and choose **Use my CSV or Excel file** with `sample.csv`. Its download should
contain the same ten addresses.

To exercise the estimate response and error handling offline, run
`python3 -B test_estimate.py`. The tests replace the network connection.

For your own data, use a private folder outside source control. Pass
`--column address` if your CSV header is `address`. The script accepts 10 to
50 distinct EVM addresses, checks each row and drops duplicates before
sending. Split a longer list yourself. Only process data you may use.

## 2. Get a free estimate

Pick Python or Postman. Both require a key for this step. Sign in to
[walletlink.social](https://walletlink.social), open the account menu and
choose **API keys**. Keep the key and real lists out of shared files, browser
code, saved examples and screenshots.

**Python.** In Bash or Zsh, this reads the key without echoing it or putting
it in your command history. Replace `sample.csv` with your file for real
coverage. Only `--send` makes a request. The script can call only the
[estimate](https://docs.walletlink.social/api-reference/estimate).

```sh
(
  printf 'API key (hidden)  '
  IFS= read -rs WALLETLINK_API_KEY
  printf '\n'
  export WALLETLINK_API_KEY
  python3 estimate.py sample.csv --send
)
```

**Postman.** Import `walletlink.postman_collection.json`. Use a private,
active environment with a local secret named `WALLETLINK_API_KEY`. Enter
only the key. Leave `WALLETLINK_BATCH_ID` empty. Send **1. Estimate
coverage**. Both requests use `WALLETLINK_BODY`, which defaults to the
synthetic JSON. To try a different list, override it locally with the entire
contents of your JSON file before estimating. Use the terminal if your
list should stay out of Postman history.

**Read the result.** Compare `data.would_bill_estimate.low` with
`X-Matches-Available`. For example, if four wallets have an indexed identity
and one of them has only an ENS name, the other three with X or Farcaster
would cost three matches. The index can change. A match does not guarantee
a reachable account. The synthetic inputs test formatting and say nothing
about your own list's coverage.

The estimate spends zero matches. Each operation uses one rate unit per
submitted address. On the default plan, ten addresses twice use 20 of 60
units per minute. With 50 addresses, wait for the rate window to reset
between calls. On a 429, check
[`X-RateLimit-Reset`](https://docs.walletlink.social/api-reference/rate-limits).

## 3. Optional metered batch

**Stop after the estimate unless you want to spend matches.** Leave the body
unchanged. Generate a fresh UUID in your terminal and keep it for retries.

```sh
python3 -c 'import uuid; print(uuid.uuid4())'
```

In Postman, set `WALLETLINK_BATCH_ID` to that UUID in the same local
environment. Send
**2. Send batch manually** on its own. Its script clears the confirmation
and uses the UUID as the `Idempotency-Key`. Leave scripts enabled. If the
request is skipped, check the active environment and both variables.

Each wallet with X or Farcaster costs one match credit. Read `meta.matched`
for the cost of a fresh [batch](https://docs.walletlink.social/api-reference/batch).
`meta.found` also includes identities such as ENS. For a retry of the identical
body within 24 hours, reenter the same UUID with the same API key. A stored
replay has `Idempotency-Replayed: true` and costs no additional matches.
A new UUID starts a new billable request. Never retry in parallel.

For larger lists or live resolution of unchecked wallets, see
[async jobs](https://docs.walletlink.social/api-reference/jobs). Their results
and cost can differ from a batch.
