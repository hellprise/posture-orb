//! PURE window geometry for the popover and overlay windows. Orb numbers mirror ORB_WINDOW / orbLayout in src/contracts.ts.

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Corner {
    Tl,
    Tc,
    Tr,
    Bl,
    Bc,
    Br,
}

const WINDOW_CY: f64 = 100.0;
const ORB_RADIUS: f64 = 36.0;
const MARGIN: f64 = 24.0;
const STRIP_W: f64 = 92.0;
const STRIP_Y: f64 = 82.0;
const STRIP_H: f64 = 36.0;
const NOTCH_W: f64 = 460.0;
const NOTCH_H: f64 = 90.0;
const MENU_BAR_MIN: f64 = 18.0;
const MENU_BAR_MAX: f64 = 50.0;

impl Corner {
    pub fn parse(s: &str) -> Option<Corner> {
        match s {
            "tl" => Some(Corner::Tl),
            "tc" => Some(Corner::Tc),
            "tr" => Some(Corner::Tr),
            "bl" => Some(Corner::Bl),
            "bc" => Some(Corner::Bc),
            "br" => Some(Corner::Br),
            _ => None,
        }
    }

    fn on_right(self) -> bool {
        matches!(self, Corner::Tr | Corner::Br)
    }

    /// Orb centre, logical, window-relative.
    fn orb_centre(self) -> (f64, f64) {
        (if self.on_right() { 200.0 } else { 100.0 }, WINDOW_CY)
    }

    fn strip(self) -> Rect {
        Rect {
            x: if self.on_right() { 72.0 } else { 136.0 },
            y: STRIP_Y,
            w: STRIP_W,
            h: STRIP_H,
        }
    }
}

/// Physical window origin that puts the orb MARGIN logical px inside the work area.
pub fn orb_window_origin(work_area: Rect, scale: f64, corner: Corner) -> (i32, i32) {
    let inset = (MARGIN + ORB_RADIUS) * scale;
    let (cx, cy) = corner.orb_centre();
    let x = match corner {
        Corner::Tl | Corner::Bl => work_area.x + inset,
        Corner::Tc | Corner::Bc => work_area.x + work_area.w / 2.0,
        Corner::Tr | Corner::Br => work_area.x + work_area.w - inset,
    };
    let y = match corner {
        Corner::Tl | Corner::Tc | Corner::Tr => work_area.y + inset,
        Corner::Bl | Corner::Bc | Corner::Br => work_area.y + work_area.h - inset,
    };
    (
        (x - cx * scale).round() as i32,
        (y - cy * scale).round() as i32,
    )
}

/// Whether a logical, window-relative point is over the orb or, with controls shown, the strip
/// and the gap leading to it.
pub fn hit_orb(local: (f64, f64), corner: Corner, controls_shown: bool) -> bool {
    let (x, y) = local;
    let (cx, cy) = corner.orb_centre();
    if (x - cx).hypot(y - cy) <= ORB_RADIUS {
        return true;
    }
    if !controls_shown {
        return false;
    }
    let strip = corner.strip();
    // One rectangle from the orb centre to the far end of the strip covers the gap too.
    let left = strip.x.min(cx);
    let right = (strip.x + strip.w).max(cx);
    (left..=right).contains(&x) && (strip.y..=strip.y + strip.h).contains(&y)
}

/// Where the popover goes, physical px: centred on the tray icon, under a tray at the top of the
/// work area and above one at the bottom, `gap` inside the work area. Without a tray rectangle it
/// takes the right edge, at the bottom when `default_bottom`.
pub fn popover_frame(
    tray: Option<Rect>,
    work: Rect,
    w: f64,
    h: f64,
    gap: f64,
    default_bottom: bool,
) -> Rect {
    let w = w.min(work.w - 2.0 * gap);
    let h = h.min(work.h - 2.0 * gap);
    let (left, top) = (work.x + gap, work.y + gap);
    let right = (work.x + work.w - gap - w).max(left);
    let bottom = (work.y + work.h - gap - h).max(top);
    let (x, at_bottom) = match tray {
        Some(t) => (
            (t.x + t.w / 2.0 - w / 2.0).clamp(left, right),
            t.y + t.h / 2.0 > work.y + work.h / 2.0,
        ),
        None => (right, default_bottom),
    };
    let y = if at_bottom { bottom } else { top };
    Rect { x, y, w, h }
}

/// Index of the monitor under the tray icon; `monitors` are (bounds, scale factor).
/// macOS reports both in the points of one screen times its scale, so with mixed scales several
/// bounds can contain the icon: `menu_bar` also asks for a menu bar height in that scale.
pub fn monitor_under(tray: Rect, monitors: &[(Rect, f64)], menu_bar: bool) -> Option<usize> {
    let (x, y) = (tray.x + tray.w / 2.0, tray.y + tray.h / 2.0);
    monitors.iter().position(|(m, scale)| {
        (m.x..m.x + m.w).contains(&x)
            && (m.y..m.y + m.h).contains(&y)
            && (!menu_bar || (MENU_BAR_MIN..=MENU_BAR_MAX).contains(&(tray.h / scale)))
    })
}

pub fn notch_frame(screen: Rect) -> Rect {
    Rect {
        x: screen.x + (screen.w - NOTCH_W) / 2.0,
        y: screen.y,
        w: NOTCH_W,
        h: NOTCH_H,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Corner; 6] = [
        Corner::Tl,
        Corner::Tc,
        Corner::Tr,
        Corner::Bl,
        Corner::Bc,
        Corner::Br,
    ];

    fn origins(area: Rect, scale: f64) -> [(i32, i32); 6] {
        ALL.map(|c| orb_window_origin(area, scale, c))
    }

    fn rect(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn origin_scale_1() {
        assert_eq!(
            origins(rect(0.0, 25.0, 1440.0, 875.0), 1.0),
            [
                (-40, -15),
                (620, -15),
                (1180, -15),
                (-40, 740),
                (620, 740),
                (1180, 740)
            ]
        );
    }

    #[test]
    fn origin_scale_2() {
        assert_eq!(
            origins(rect(0.0, 25.0, 1440.0, 875.0), 2.0),
            [
                (-80, -55),
                (520, -55),
                (920, -55),
                (-80, 580),
                (520, 580),
                (920, 580)
            ]
        );
    }

    #[test]
    fn origin_scale_1_5() {
        assert_eq!(
            origins(rect(0.0, 25.0, 1440.0, 875.0), 1.5),
            [
                (-60, -35),
                (570, -35),
                (1050, -35),
                (-60, 660),
                (570, 660),
                (1050, 660)
            ]
        );
    }

    #[test]
    fn origin_monitor_to_the_left() {
        assert_eq!(
            origins(rect(-1920.0, -200.0, 1920.0, 1080.0), 1.0),
            [
                (-1960, -240),
                (-1060, -240),
                (-260, -240),
                (-1960, 720),
                (-1060, 720),
                (-260, 720)
            ]
        );
    }

    #[test]
    fn origin_rounds_at_the_end() {
        // At 1.25: 0.3 + 75 - 125 = -49.7 on both axes.
        assert_eq!(
            orb_window_origin(rect(0.3, 0.3, 1440.0, 875.0), 1.25, Corner::Tl),
            (-50, -50)
        );
    }

    #[test]
    fn origin_rounds_the_sum_not_the_terms() {
        // At 1.255: 0.3 + 75.3 - 125.5 = -49.9 on both axes; rounding term by term gives -51.
        assert_eq!(
            orb_window_origin(rect(0.3, 0.3, 1440.0, 875.0), 1.255, Corner::Tl),
            (-50, -50)
        );
    }

    #[test]
    fn origin_bottom_right_of_a_scaled_monitor_to_the_left() {
        assert_eq!(
            orb_window_origin(rect(-1920.0, -200.0, 1920.0, 1080.0), 1.5, Corner::Br),
            (-390, 640)
        );
    }

    #[test]
    fn hit_circle() {
        assert!(hit_orb((100.0, 100.0), Corner::Tl, false));
        assert!(hit_orb((100.0, 64.1), Corner::Tl, false));
        assert!(!hit_orb((100.0, 63.9), Corner::Tl, false));
        assert!(hit_orb((64.1, 100.0), Corner::Bc, false));
        assert!(!hit_orb((63.9, 100.0), Corner::Bc, false));
        assert!(hit_orb((200.0, 100.0), Corner::Br, false));
        assert!(!hit_orb((100.0, 100.0), Corner::Br, false));
    }

    #[test]
    fn hit_strip_only_when_shown() {
        for p in [(180.0, 100.0), (227.9, 82.1), (227.9, 117.9)] {
            assert!(!hit_orb(p, Corner::Tl, false), "{p:?}");
            assert!(hit_orb(p, Corner::Tl, true), "{p:?}");
        }
        assert!(!hit_orb((228.1, 100.0), Corner::Tl, true));
        assert!(!hit_orb((180.0, 81.9), Corner::Tl, true));
        assert!(!hit_orb((180.0, 118.1), Corner::Tl, true));
    }

    #[test]
    fn hit_gap_between_orb_and_strip() {
        // Outside the circle (dx 35, dy 17), left of the strip.
        assert!(!hit_orb((135.0, 83.0), Corner::Tl, false));
        assert!(hit_orb((135.0, 83.0), Corner::Tl, true));
        assert!(hit_orb((165.0, 83.0), Corner::Tr, true));
    }

    #[test]
    fn hit_mirrored_on_the_right() {
        for c in [Corner::Tr, Corner::Br] {
            assert!(hit_orb((120.0, 100.0), c, true));
            assert!(!hit_orb((120.0, 100.0), c, false));
            assert!(hit_orb((72.1, 82.1), c, true));
            assert!(!hit_orb((71.9, 100.0), c, true));
            assert!(!hit_orb((250.0, 100.0), c, true));
        }
    }

    #[test]
    fn notch_is_centred_at_the_top() {
        assert_eq!(
            notch_frame(rect(0.0, 0.0, 1440.0, 900.0)),
            rect(490.0, 0.0, 460.0, 90.0)
        );
        assert_eq!(
            notch_frame(rect(-1920.0, -200.0, 1920.0, 1080.0)),
            rect(-1190.0, -200.0, 460.0, 90.0)
        );
    }

    #[test]
    fn popover_under_a_tray_at_the_top() {
        let work = rect(0.0, 66.0, 3024.0, 1898.0);
        let frame = |x| {
            let tray = Some(rect(x, 0.0, 60.0, 66.0));
            popover_frame(tray, work, 760.0, 1200.0, 16.0, false)
        };
        assert_eq!(frame(2400.0), rect(2050.0, 82.0, 760.0, 1200.0));
        assert_eq!(frame(2960.0), rect(2248.0, 82.0, 760.0, 1200.0));
    }

    #[test]
    fn popover_above_a_tray_at_the_bottom() {
        let work = rect(0.0, 0.0, 1920.0, 1032.0);
        let tray = Some(rect(1700.0, 1040.0, 24.0, 24.0));
        assert_eq!(
            popover_frame(tray, work, 380.0, 700.0, 8.0, true),
            rect(1522.0, 324.0, 380.0, 700.0)
        );
        assert_eq!(
            popover_frame(tray, work, 380.0, 1100.0, 8.0, true),
            rect(1522.0, 8.0, 380.0, 1016.0)
        );
    }

    #[test]
    fn popover_without_a_tray() {
        let work = rect(0.0, 0.0, 1920.0, 1032.0);
        assert_eq!(
            popover_frame(None, work, 380.0, 700.0, 8.0, true),
            rect(1532.0, 324.0, 380.0, 700.0)
        );
        assert_eq!(
            popover_frame(None, work, 380.0, 700.0, 8.0, false),
            rect(1532.0, 8.0, 380.0, 700.0)
        );
    }

    #[test]
    fn popover_stays_inside_a_monitor_to_the_left() {
        let work = rect(-1920.0, 0.0, 1920.0, 1032.0);
        let frame = |x| {
            let tray = Some(rect(x, 1040.0, 24.0, 24.0));
            popover_frame(tray, work, 380.0, 700.0, 8.0, true)
        };
        assert_eq!(frame(-1915.0), rect(-1912.0, 324.0, 380.0, 700.0));
        assert_eq!(frame(-20.0), rect(-388.0, 324.0, 380.0, 700.0));
    }

    #[test]
    fn monitor_under_the_tray() {
        let two = [
            (rect(0.0, 0.0, 1920.0, 1080.0), 1.0),
            (rect(1920.0, 0.0, 1920.0, 1080.0), 1.0),
        ];
        let tray = rect(2000.0, 1040.0, 24.0, 24.0);
        assert_eq!(monitor_under(tray, &two, false), Some(1));
        let outside = rect(9000.0, 0.0, 24.0, 24.0);
        assert_eq!(monitor_under(outside, &two, false), None);
    }

    #[test]
    fn monitor_under_the_tray_with_mixed_scales_on_macos() {
        // Laptop: 1512 pt at scale 2. External: scale 1, to its right at x 1512 pt.
        let two = [
            (rect(0.0, 0.0, 3024.0, 1964.0), 2.0),
            (rect(1512.0, 0.0, 1920.0, 1080.0), 1.0),
        ];
        let on_laptop = rect(2800.0, 0.0, 60.0, 66.0);
        assert_eq!(monitor_under(on_laptop, &two, true), Some(0));
        let on_external = rect(2800.0, 0.0, 30.0, 24.0);
        assert_eq!(monitor_under(on_external, &two, true), Some(1));
    }

    #[test]
    fn parse_corner() {
        let names = ["tl", "tc", "tr", "bl", "bc", "br"];
        assert_eq!(names.map(Corner::parse), ALL.map(Some));
        assert_eq!(Corner::parse("xx"), None);
        assert_eq!(Corner::parse("TL"), None);
    }
}
