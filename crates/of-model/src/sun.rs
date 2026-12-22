//! Sun position for sun lights and solar access studies, from the NOAA
//! solar calculator formulas (accurate to about a minute of arc for years
//! 1800–2100). Model axes: Y up, north toward -Z, east toward +X.

/// A local date and time.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LocalTime {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
}

/// Parse `YYYY-MM-DDTHH:MM`, with every digit.
pub fn parse_time(s: &str) -> Result<LocalTime, String> {
    let bad = || format!("time {s:?} is not YYYY-MM-DDTHH:MM");
    let (date, clock) = s.split_once('T').ok_or_else(bad)?;
    // `2026-6-1` and `+026` would parse as numbers.
    let shape = |c: char| if c.is_ascii_digit() { '0' } else { c };
    if s.chars().map(shape).ne("0000-00-00T00:00".chars()) {
        return Err(bad());
    }
    let d: Vec<&str> = date.split('-').collect();
    let c: Vec<&str> = clock.split(':').collect();
    let t = LocalTime {
        year: d[0].parse().map_err(|_| bad())?,
        month: d[1].parse().map_err(|_| bad())?,
        day: d[2].parse().map_err(|_| bad())?,
        hour: c[0].parse().map_err(|_| bad())?,
        minute: c[1].parse().map_err(|_| bad())?,
    };
    if !(1..=12).contains(&t.month)
        || !(1..=days_in(t.year, t.month)).contains(&t.day)
        || t.hour > 23
        || t.minute > 59
    {
        return Err(bad());
    }
    Ok(t)
}

fn days_in(year: i32, month: u32) -> u32 {
    match month {
        2 if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Check a latitude and longitude (degrees) and offset from UTC (hours).
pub fn check_place(latitude: f64, longitude: f64, utc_offset: f64) -> Result<(), String> {
    if !(-90.0..=90.0).contains(&latitude) {
        return Err("latitude must be between -90 and 90 degrees".into());
    }
    if !(-180.0..=180.0).contains(&longitude) {
        return Err("longitude must be between -180 and 180 degrees".into());
    }
    if !(-14.0..=14.0).contains(&utc_offset) {
        return Err("the UTC offset must be between -14 and 14 hours".into());
    }
    Ok(())
}

/// Julian day of a UTC date and time.
fn julian_day(year: i32, month: u32, day: u32, hours: f64) -> f64 {
    let (y, m) = if month <= 2 {
        (year - 1, month + 12)
    } else {
        (year, month)
    };
    let a = (y as f64 / 100.0).floor();
    let b = 2.0 - a + (a / 4.0).floor();
    (365.25 * (y as f64 + 4716.0)).floor() + (30.6001 * (m as f64 + 1.0)).floor() + day as f64 + b
        - 1524.5
        + hours / 24.0
}

/// Solar elevation and azimuth (clockwise from north), radians.
pub fn position(latitude: f64, longitude: f64, t: LocalTime, utc_offset: f64) -> (f64, f64) {
    let hours = t.hour as f64 + t.minute as f64 / 60.0 - utc_offset;
    let jd = julian_day(t.year, t.month, t.day, hours);
    let jc = (jd - 2_451_545.0) / 36_525.0;
    let rad = f64::to_radians;
    let l0 = (280.46646 + jc * (36_000.769_83 + jc * 0.000_303_2)).rem_euclid(360.0);
    let m = 357.52911 + jc * (35_999.050_29 - 0.000_153_7 * jc);
    let e = 0.016_708_634 - jc * (0.000_042_037 + 0.000_000_126_7 * jc);
    let c = rad(m).sin() * (1.914_602 - jc * (0.004_817 + 0.000_014 * jc))
        + rad(2.0 * m).sin() * (0.019_993 - 0.000_101 * jc)
        + rad(3.0 * m).sin() * 0.000_289;
    let true_long = l0 + c;
    let omega = 125.04 - 1934.136 * jc;
    let app_long = true_long - 0.005_69 - 0.004_78 * rad(omega).sin();
    let mean_obliq =
        23.0 + (26.0 + (21.448 - jc * (46.815 + jc * (0.000_59 - jc * 0.001_813))) / 60.0) / 60.0;
    let obliq = mean_obliq + 0.002_56 * rad(omega).cos();
    let decl = (rad(obliq).sin() * rad(app_long).sin()).asin();
    let y = rad(obliq / 2.0).tan().powi(2);
    let eq_time = 4.0
        * (y * (2.0 * rad(l0)).sin() - 2.0 * e * rad(m).sin()
            + 4.0 * e * y * rad(m).sin() * (2.0 * rad(l0)).cos()
            - 0.5 * y * y * (4.0 * rad(l0)).sin()
            - 1.25 * e * e * (2.0 * rad(m)).sin())
        .to_degrees();
    let minutes_utc = hours * 60.0;
    let true_solar = (minutes_utc + eq_time + 4.0 * longitude).rem_euclid(1440.0);
    let hour_angle = if true_solar / 4.0 < 0.0 {
        true_solar / 4.0 + 180.0
    } else {
        true_solar / 4.0 - 180.0
    };
    let lat = rad(latitude);
    let ha = rad(hour_angle);
    let zenith = (lat.sin() * decl.sin() + lat.cos() * decl.cos() * ha.cos())
        .clamp(-1.0, 1.0)
        .acos();
    let elevation = std::f64::consts::FRAC_PI_2 - zenith;
    // From the sun's east and north components, which hold at the poles too:
    // there north is the direction it has all along the place's meridian.
    let east = -decl.cos() * ha.sin();
    let north = lat.cos() * decl.sin() - lat.sin() * decl.cos() * ha.cos();
    let azimuth = east.atan2(north).rem_euclid(std::f64::consts::TAU);
    (elevation, azimuth)
}

/// Direction toward the sun in model axes, or `None` when it is below the
/// horizon.
pub fn direction(latitude: f64, longitude: f64, t: LocalTime, utc_offset: f64) -> Option<[f64; 3]> {
    let (el, az) = position(latitude, longitude, t, utc_offset);
    if el <= 0.0 {
        return None;
    }
    // North is -Z and east +X; azimuth runs clockwise from north.
    Some([el.cos() * az.sin(), el.sin(), -el.cos() * az.cos()])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_noaa_reference() {
        // Boulder, Colorado (40° N, 105° W), 2010-06-21 at 13:02 daylight
        // time (UTC-6) is solar noon: due south at 90° - 40° + 23.44°.
        let t = parse_time("2010-06-21T13:02").unwrap();
        let (el, az) = position(40.0, -105.0, t, -6.0);
        assert!((el.to_degrees() - 73.44).abs() < 0.1, "{}", el.to_degrees());
        assert!((az.to_degrees() - 180.0).abs() < 1.0, "{}", az.to_degrees());
        // An hour earlier the sun is lower and to the south-east: by the
        // spherical triangle with hour angle -15.5°, elevation 68.9° and
        // azimuth 137°.
        let t = parse_time("2010-06-21T12:00").unwrap();
        let (el, az) = position(40.0, -105.0, t, -6.0);
        assert!((el.to_degrees() - 68.9).abs() < 0.2, "{}", el.to_degrees());
        assert!((az.to_degrees() - 137.1).abs() < 1.0, "{}", az.to_degrees());
        let d = direction(40.0, -105.0, t, -6.0).unwrap();
        assert!(d[1] > 0.9 && d[2] > 0.0, "{d:?}");
    }

    #[test]
    fn southern_afternoons_and_the_poles() {
        // Sydney (33.87° S, 151.21° E, UTC+10) in the afternoon of the June
        // solstice: 4.8 minutes ahead of the zone's meridian, less 1.8 for
        // the equation of time, so 15:00 has an hour angle of 45.8°. The
        // spherical triangle with declination 23.44° gives elevation 18.1°
        // and azimuth 316.2°, north-west.
        let t = parse_time("2026-06-21T15:00").unwrap();
        let (el, az) = position(-33.87, 151.21, t, 10.0);
        assert!((el.to_degrees() - 18.1).abs() < 0.3, "{}", el.to_degrees());
        assert!((az.to_degrees() - 316.2).abs() < 0.5, "{}", az.to_degrees());
        // At a pole the sun circles at the height of its declination, an hour
        // for every 15°.
        for (pole, date) in [(90.0, "2026-06-21"), (-90.0, "2026-12-21")] {
            let at = |hour: u32| {
                let t = parse_time(&format!("{date}T{hour:02}:00")).unwrap();
                position(pole, 0.0, t, 0.0)
            };
            for hour in 0..23 {
                let ((el, a), (_, b)) = (at(hour), at(hour + 1));
                assert!((el.to_degrees() - 23.44).abs() < 0.05);
                let turn = (b - a).to_degrees() * f64::signum(pole);
                assert!(
                    (turn.rem_euclid(360.0) - 15.0).abs() < 0.1,
                    "{hour}: {turn}"
                );
            }
        }
    }

    #[test]
    fn night_and_bad_times() {
        let t = parse_time("2010-06-21T01:00").unwrap();
        assert!(direction(40.0, -105.0, t, -6.0).is_none());
        assert!(parse_time("2010-13-01T10:00").is_err());
        for loose in [
            "noon",
            "2026-6-1T12:00",
            "2026-06-01T9:00",
            "+026-06-01T09:00",
        ] {
            assert!(parse_time(loose).is_err(), "{loose}");
        }
        assert!(parse_time("2023-02-29T10:00").is_err());
        assert!(parse_time("2024-02-29T10:00").is_ok());
    }
}
