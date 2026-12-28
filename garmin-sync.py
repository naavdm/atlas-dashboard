"""Optional local Garmin Connect bridge. Requires garminconnect==0.3.17."""
import argparse
from datetime import datetime, timezone
from getpass import getpass
import json
import logging
import math
import os
from pathlib import Path
import tempfile
import time

# Only dated metrics go into the snapshot. Never serialize a whole API response.
FIELDS = {
    "restingHeartRate": "restingHeartRate", "stress": "averageStressLevel",
    "steps": "totalSteps", "stepGoal": "dailyStepGoal",
    "bodyBatteryHigh": "bodyBatteryHighestValue", "bodyBatteryLow": "bodyBatteryLowestValue",
    "bodyBatteryCharged": "bodyBatteryChargedValue", "bodyBatteryDrained": "bodyBatteryDrainedValue",
    "minHeartRate": "minHeartRate", "maxHeartRate": "maxHeartRate",
    "distanceMeters": "totalDistanceMeters", "activeCalories": "activeKilocalories",
    "moderateMinutes": "moderateIntensityMinutes", "vigorousMinutes": "vigorousIntensityMinutes",
    "wakingRespiration": "avgWakingRespirationValue",
}


def snapshot(stats, sleep, battery):
    rows = []

    def add(metric, value, day, divisor=1, at=None):
        if type(value) not in (int, float) or not math.isfinite(value) or value < 0 or not day:
            return
        row = dict(metric=metric, value=round(value/divisor, 2), calendarDate=day)
        if at:
            row["observedAt"] = at.isoformat()
        rows.append(row)

    for metric, field in FIELDS.items():
        add(metric, stats.get(field), stats.get("calendarDate"))
    add("restMinutes", stats.get("restStressDuration"), stats.get("calendarDate"), 60)
    add("highStressMinutes", stats.get("highStressDuration"), stats.get("calendarDate"), 60)
    dto = sleep.get("dailySleepDTO") or {}
    day = dto.get("calendarDate")
    add("sleepMinutes", dto.get("sleepTimeSeconds"), day, 60)
    for stage in ("deepSleep", "lightSleep", "remSleep", "awakeSleep"):
        add(stage+"Minutes", dto.get(stage+"Seconds"), day, 60)
    add("sleepScore", ((dto.get("sleepScores") or {}).get("overall") or {}).get("value"), day)
    add("sleepHeartRate", dto.get("avgHeartRate"), day)
    add("overnightHrv", sleep.get("avgOvernightHrv"), day)
    add("sleepRespiration", dto.get("averageRespirationValue"), day)
    points = [p for item in battery for p in (item.get("bodyBatteryValuesArray") or [])
              if isinstance(p, list) and len(p) == 2 and type(p[0]) in (int, float)
              and 1e12 < p[0] <= time.time()*1000 + 60000
              and type(p[1]) in (int, float) and 0 <= p[1] <= 100]
    if points:
        millis, value = max(points)
        at = datetime.fromtimestamp(millis/1000, timezone.utc)
        add("bodyBattery", value, at.astimezone().date().isoformat(), at=at)
    if not rows:
        raise ValueError("No readings")
    return {"readings": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true", help="Update once and exit")
    parser.add_argument("--forget", action="store_true", help="Remove this helper's local session and snapshot")
    args = parser.parse_args()
    os.umask(0o077)
    logging.disable(logging.CRITICAL)
    root = Path.home() / ".atlas-wearable"
    tokens = root / "session"
    target = root / "latest.json"
    if root.is_symlink() or tokens.is_symlink():
        raise SystemExit("Use a private folder for Atlas.")
    for directory in (root, tokens):
        directory.mkdir(mode=0o700, exist_ok=True)
        if os.name == "posix" and (directory.stat().st_mode & 0o077 or directory.owner() != Path.home().owner()):
            raise SystemExit("Atlas needs a private folder.")
    session = tokens / "garmin_tokens.json"
    if args.forget:
        session.unlink(missing_ok=True)
        target.unlink(missing_ok=True)
        return
    from garminconnect import (Garmin, GarminConnectAuthenticationError,
                               GarminConnectNotFoundError, GarminConnectTooManyRequestsError)
    os.environ.pop("GARMINTOKENS", None)
    if not session.exists():
        print("Unofficial Garmin Connect client. Saves a local session and dated readings.")
        client = Garmin(email=input("Garmin email: ").strip(), password=getpass("Password: "),
                        prompt_mfa=lambda: getpass("Verification code: "), retry_attempts=1)
        client.login()
        client.client.dump(str(tokens))
        del client

    while True:
        try:
            api = Garmin(retry_attempts=1)
            api.login(str(tokens))
            today = datetime.now().date().isoformat()

            def get(method, empty):
                try:
                    return method(today) or empty
                except GarminConnectNotFoundError:
                    return empty

            data = snapshot(get(api.get_stats, {}), get(api.get_sleep_data, {}), get(api.get_body_battery, []))
            api.client.dump(str(tokens))
            with tempfile.NamedTemporaryFile(mode="w", dir=root, delete=False) as out:
                json.dump(data, out, allow_nan=False)
            try:
                os.replace(out.name, target)
            finally:
                Path(out.name).unlink(missing_ok=True)
            print("Updated", target, flush=True)
        except GarminConnectAuthenticationError:
            raise SystemExit("Session expired. Run with --forget and reconnect.")
        except GarminConnectTooManyRequestsError:
            raise SystemExit("Garmin rate limit reached. Try again later.")
        except Exception:
            if args.once:
                raise
            print("Update unavailable. Retrying in 30 minutes.", flush=True)
        if args.once:
            return
        time.sleep(1800)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except ImportError:
        raise SystemExit("Install garminconnect==0.3.17 in a private Python environment.")
    except Exception:
        raise SystemExit("Sync could not finish. Check your connection, local folder and Garmin sign-in.")

