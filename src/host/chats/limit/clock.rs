//! Some CLIs supply only a clock in their terminal error. Never assume
//! the phone and the provider share a time zone. Ignore ambiguous DST times.
use super::detect::plausible;
use jiff::{
    civil::{Date, Time},
    tz::TimeZone,
    Timestamp,
};
use regex::Regex;
use std::sync::LazyLock;

pub(super) fn deadline(s: &str, at: u64) -> Option<u64> {
    static CLOCK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(?i-u)\b(?:resets|try again)(?: at)?\s+(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+([0-9]{1,2}),?(?: at)?\s+)?([0-9]{1,2})(?::([0-9]{2}))?\s*(am|pm)?\s*\((UTC|[a-z_]+(?:/[a-z_+-]+){1,2})\)"
    ).unwrap()
    });
    let m = CLOCK.captures(&s[..s.floor_char_boundary(2048)])?;
    let zone = TimeZone::get(&m[6]).ok()?;
    let local = zone.to_datetime(Timestamp::from_millisecond(at.try_into().ok()?).ok()?);
    let mut hour: i8 = m[3].parse().ok()?;
    if let Some(half) = m.get(5) {
        if !(1..=12).contains(&hour) {
            return None;
        }
        hour = hour % 12
            + if half.as_str().eq_ignore_ascii_case("pm") {
                12
            } else {
                0
            };
    } else if m.get(4).is_none() {
        return None;
    }
    let minute = m.get(4).map_or("0", |v| v.as_str()).parse().ok()?;
    let time = Time::new(hour, minute, 0, 0).ok()?;
    let date = if let Some(month) = m.get(1) {
        let month = [
            "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
        ]
        .iter()
        .position(|v| month.as_str().eq_ignore_ascii_case(v))? as i8
            + 1;
        let year = local.year() + i16::from(month < local.month());
        Date::new(year, month, m[2].parse().ok()?).ok()?
    } else if time <= local.time() {
        local.date().tomorrow().ok()?
    } else {
        local.date()
    };
    let ts = zone
        .to_ambiguous_timestamp(date.to_datetime(time))
        .unambiguous()
        .ok()?;
    let end = u64::try_from(ts.as_millisecond()).ok()?;
    plausible(at, end).then_some(end)
}

#[test]
fn explicit_zone_only() {
    fn ms(t: &str) -> u64 {
        t.parse::<Timestamp>().unwrap().as_millisecond() as u64
    }
    let before = ms("2026-12-31T20:01:00Z");
    for msg in [
        "resets 12am (Europe/Moscow)",
        "resets Jan 1, 00:00 (Europe/Moscow)",
        "Resets Jan 1 at 12:00 AM (Europe/Moscow)",
    ] {
        assert_eq!(deadline(msg, before), Some(ms("2026-12-31T21:00:00Z")));
    }
    assert_eq!(
        deadline("resets 12:15pm (UTC)", before),
        Some(ms("2027-01-01T12:15Z"))
    );
    for bad in [
        "resets 10pm",
        "resets 8pm (unknown)",
        "resets 25:00 (UTC)",
        "resets Feb 31 5am (UTC)",
    ] {
        assert_eq!(deadline(bad, before), None);
    }
    assert_eq!(
        deadline("resets 1:15am (America/New_York)", ms("2026-11-01T04:05Z")),
        None
    );
}
