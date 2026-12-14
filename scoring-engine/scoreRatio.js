// Smooth interpolation of a raw ratio into a 0-100% band score. Extracted from index.html (V2.9).
// Bands: 100% at/beyond excellent, 82% at good, 60% at fair, 35% at poor, linear in between.
// Past poor (SCORING_REVISION 12): no cliff. The fair -> poor slope (25 percentage points per band width
// |poor - fair|) continues until it reaches 0 at poor + 1.4 x |poor - fair|, in the ratio's own direction.
// Nothing new is introduced: the floor follows from each ratio's own fair and poor.
export const PAST_POOR_BANDS = 0.35 / 0.25;   // 1.4 band widths from 35% to 0
export const pastPoorFloor = (benchmarks, direction) => {
    const width = Math.abs(benchmarks.poor - benchmarks.fair);
    return direction === 'higher' ? benchmarks.poor - PAST_POOR_BANDS * width : benchmarks.poor + PAST_POOR_BANDS * width;
};
const pastPoor = (distance, width) => Math.max(0, 0.35 - 0.25 * (distance / width));

// The band percentage (0..1) before points are rounded; scoreRatio wraps it.
export function ratioPercentage(value, benchmarks, direction) {
    const { excellent, good, fair, poor } = benchmarks;
    let percentage = 0;

    if (direction === 'higher') {
        if (value >= excellent) {
            percentage = 1.00;
        } else if (value >= good) {
            const range = excellent - good;
            const position = value - good;
            percentage = 0.82 + (0.18 * (position / range));
        } else if (value >= fair) {
            const range = good - fair;
            const position = value - fair;
            percentage = 0.60 + (0.22 * (position / range));
        } else if (value >= poor) {
            const range = fair - poor;
            const position = value - poor;
            percentage = 0.35 + (0.25 * (position / range));
        } else {
            percentage = Number.isFinite(value) ? pastPoor(poor - value, Math.abs(fair - poor)) : 0;
        }
    } else {
        if (value <= excellent) {
            percentage = 1.00;
        } else if (value <= good) {
            const range = good - excellent;
            const position = value - excellent;
            percentage = 1.00 - (0.18 * (position / range));
        } else if (value <= fair) {
            const range = fair - good;
            const position = value - good;
            percentage = 0.82 - (0.22 * (position / range));
        } else if (value <= poor) {
            const range = poor - fair;
            const position = value - fair;
            percentage = 0.60 - (0.25 * (position / range));
        } else {
            percentage = Number.isFinite(value) ? pastPoor(value - poor, Math.abs(poor - fair)) : 0;
        }
    }

    return percentage;
}

export function scoreRatio(value, benchmarks, maxPoints, direction) {
    return {
        value,
        score: Math.round(ratioPercentage(value, benchmarks, direction) * maxPoints * 100) / 100,
        maxPoints
    };
}
