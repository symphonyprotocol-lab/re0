/*
 * The site's logo as the header sets it (site-brand.tsx, `.site-brand` in
 * site-frame.css): the coral bubble -- 30×26, corners 12/12/12/4 -- with a
 * white "0" at 14px, 8px apart from "re0" at 22px, all in Nunito 900 with
 * -0.5px letter-spacing and a 1.2 line-height. The glyphs are outlines, so a
 * card needs no font file and none can fail to load: Nunito (Google Fonts,
 * wght 900) shaped with HarfBuzz and drawn through fontTools' SVGPathPen at
 * the positions a browser gives them, in the header's pixels. The box is the
 * header's line box (26.4px), so the text sits on the bubble as on the page.
 */
const WIDTH = 71.26;
const HEIGHT = 26.4;
/** The bubble, 0.2px down to centre it in the line box. */
const BUBBLE = 'M12 0.2H18A12 12 0 0 1 30 12.2V14.2A12 12 0 0 1 18 26.2H4A4 4 0 0 1 0 22.2V12.2A12 12 0 0 1 12 0.2Z';
const ZERO =
  'M15.25 17.96Q13.43 17.96 12.46 16.62Q11.48 15.29 11.48 12.84Q11.48 11.18 11.92 10.06Q12.35 8.93 13.19 8.36Q14.03 7.78 15.25 7.78Q17.08 7.78 18.05 9.07Q19.02 10.36 19.02 12.82Q19.02 14.46 18.58 15.61Q18.15 16.76 17.31 17.36Q16.47 17.96 15.25 17.96ZM15.25 15.92Q15.92 15.92 16.25 15.18Q16.58 14.45 16.58 12.82Q16.58 11.21 16.25 10.52Q15.92 9.83 15.25 9.83Q14.58 9.83 14.25 10.52Q13.92 11.21 13.92 12.82Q13.92 14.45 14.25 15.18Q14.58 15.92 15.25 15.92Z';
const RE0 =
  'M41.15 20.64Q40.18 20.64 39.66 20.13Q39.14 19.62 39.14 18.66V11.37Q39.14 10.43 39.64 9.92Q40.13 9.42 41.06 9.42Q41.98 9.42 42.47 9.92Q42.95 10.43 42.95 11.37V12.28H42.73Q42.95 10.96 43.86 10.19Q44.78 9.42 46.14 9.37Q46.78 9.35 47.1 9.69Q47.42 10.03 47.44 10.96Q47.44 11.75 47.11 12.21Q46.78 12.67 45.85 12.76L45.35 12.8Q44.18 12.91 43.65 13.45Q43.13 13.99 43.13 15.05V18.66Q43.13 19.62 42.62 20.13Q42.11 20.64 41.15 20.64ZM53.89 20.68Q51.91 20.68 50.47 19.99Q49.03 19.29 48.26 18.02Q47.49 16.74 47.49 15Q47.49 13.33 48.23 12.07Q48.96 10.8 50.25 10.09Q51.54 9.37 53.19 9.37Q54.4 9.37 55.39 9.76Q56.38 10.14 57.08 10.88Q57.78 11.62 58.15 12.65Q58.51 13.68 58.51 14.96Q58.51 15.4 58.27 15.61Q58.03 15.82 57.5 15.82H50.77V13.97H55.65L55.3 14.26Q55.3 13.44 55.08 12.94Q54.86 12.43 54.43 12.17Q54 11.9 53.36 11.9Q52.68 11.9 52.19 12.22Q51.69 12.54 51.43 13.16Q51.16 13.77 51.16 14.7V14.89Q51.16 16.46 51.86 17.13Q52.55 17.8 54 17.8Q54.48 17.8 55.11 17.68Q55.74 17.56 56.31 17.34Q56.88 17.12 57.3 17.26Q57.72 17.4 57.95 17.74Q58.18 18.08 58.2 18.51Q58.22 18.94 58 19.35Q57.78 19.76 57.28 19.98Q56.51 20.33 55.64 20.5Q54.77 20.68 53.89 20.68ZM65.16 20.68Q62.3 20.68 60.77 18.58Q59.24 16.48 59.24 12.63Q59.24 10.03 59.92 8.26Q60.61 6.49 61.93 5.59Q63.25 4.69 65.16 4.69Q68.04 4.69 69.56 6.71Q71.08 8.73 71.08 12.61Q71.08 15.18 70.4 16.98Q69.71 18.79 68.39 19.73Q67.07 20.68 65.16 20.68ZM65.16 17.47Q66.22 17.47 66.73 16.31Q67.25 15.16 67.25 12.61Q67.25 10.08 66.73 8.99Q66.22 7.9 65.16 7.9Q64.1 7.9 63.59 8.99Q63.07 10.08 63.07 12.61Q63.07 15.16 63.59 16.31Q64.1 17.47 65.16 17.47Z';

/** The header's coral (`--color-re-coral-500`). */
export const BRAND_CORAL = '#ff5a3c';

/**
 * The header's logo for the `next/og` cards. `size` is the font size of
 * "re0" (22 in the header), which scales the whole; `color` its fill.
 */
export function OgWordmark({ size, color }: { size: number; color: string }) {
  const scale = size / 22;
  return (
    <svg width={WIDTH * scale} height={HEIGHT * scale} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <path d={BUBBLE} fill={BRAND_CORAL} />
      <path d={ZERO} fill="#ffffff" />
      <path d={RE0} fill={color} />
    </svg>
  );
}
