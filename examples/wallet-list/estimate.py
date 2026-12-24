"""Check a wallet CSV locally. Only --send contacts the free estimate endpoint."""
import argparse
import csv
import http.client
import json
import os
import re
import sys


def read_wallets(stream, column):
    reader = csv.DictReader(stream, strict=True)
    if not reader.fieldnames or reader.fieldnames.count(column) != 1:
        raise ValueError(f"Expected exactly one column named {column!r}.")
    wallets = {}
    count = 0
    for row in reader:
        value = (row.get(column) or "").strip()
        if None in row or None in row.values() or not re.fullmatch(r"0x[0-9a-fA-F]{40}", value):
            raise ValueError(f"Check the address or column count on line {reader.line_num}.")
        wallets[value.lower()] = None
        count += 1
        if len(wallets) > 50:
            raise ValueError("This example accepts up to 50 distinct wallets. Use a smaller sample.")
    if len(wallets) < 10:
        raise ValueError("An estimate requires at least 10 distinct wallets.")
    return list(wallets), count


def estimate(wallets, key):
    if not key or not key.isascii() or not key.isprintable() or any(c.isspace() for c in key):
        raise ValueError("Set WALLETLINK_API_KEY in your local environment.")
    connection = http.client.HTTPSConnection("walletlink.social", timeout=20)
    try:
        connection.request(
            "POST", "/api/v1/estimate", json.dumps({"wallets": wallets}),
            {"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        )
        response = connection.getresponse()
        if response.status == 401:
            raise ValueError("Check WALLETLINK_API_KEY and try the estimate again.")
        if response.status == 429:
            raise ValueError("Rate limit reached. Wait for your limit to reset before retrying.")
        if response.status != 200:
            raise ValueError(f"Estimate request failed (HTTP {response.status}).")
        result = json.loads(response.read(65536))["data"]
        requested = result["requested"]
        indexed = result["in_index"]
        checked = result["previously_checked_empty"]
        unknown = result["never_checked"]
        billable = result["would_bill_estimate"]["low"]
        numbers = (requested, indexed, checked, unknown, billable)
        if (any(type(n) is not int or n < 0 for n in numbers)
                or requested != len(wallets) or indexed + checked + unknown != requested
                or billable > indexed):
            raise ValueError("Inconsistent counts in the estimate. No results to show.")
        balance = response.getheader("X-Matches-Available", "")
        return indexed, checked, unknown, billable, int(balance) if balance.isdecimal() else None
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("csv_file")
    parser.add_argument("--column", default="wallet", help="Address column header (default wallet)")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write-json", metavar="FILE",
                      help="Save the address-only request locally in a new file")
    mode.add_argument("--send", action="store_true",
                      help="Send distinct addresses to walletlink.social for a credit-free estimate")
    args = parser.parse_args()
    with open(args.csv_file, encoding="utf-8-sig", newline="") as stream:
        wallets, count = read_wallets(stream, args.column)
    print(f"{count} rows. {len(wallets)} distinct wallets. {count-len(wallets)} duplicates.")
    if args.write_json is not None:
        fd = os.open(args.write_json, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            json.dump({"wallets": wallets}, output, indent=2)
        print("Saved the request locally. No lookup ran.")
        return
    if not args.send:
        print("Local validation only. Use --send to request aggregate counts from walletlink.social.")
        return
    indexed, checked, unknown, billable, balance = estimate(
        wallets, os.environ.get("WALLETLINK_API_KEY")
    )
    print(f"Any indexed identity  {indexed}")
    print(f"Checked and empty     {checked}")
    print(f"Never checked         {unknown}")
    print(f"X or Farcaster        {billable} of {len(wallets)} ({billable/len(wallets):.1%})")
    print(f"Estimated batch cost at this snapshot  {billable} match credits")
    if balance is not None:
        print(f"Available match credits               {balance}")
        if balance == 0 or billable > balance:
            print("Stop here. Check your balance before a batch lookup.")
    print("Estimate only. No identities returned or match credits spent.")


if __name__ == "__main__":
    try:
        main()
    except FileExistsError:
        sys.exit("The output file exists. Choose a new path to avoid overwriting it.")
    except (OSError, csv.Error, http.client.HTTPException, KeyError, TypeError, UnicodeError,
            json.JSONDecodeError) as exc:
        sys.exit(f"Could not complete the estimate ({type(exc).__name__}).")
    except ValueError as exc:
        sys.exit(str(exc))
