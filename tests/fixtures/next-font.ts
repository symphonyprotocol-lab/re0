/** `next/font/google` for tests: the real one only exists inside Next's compiler. Each font is its variable's name. */
const font = (options: { variable?: string } = {}) => ({ className: 'font', variable: options.variable?.slice(2) ?? 'font', style: { fontFamily: 'font' } });

export const Inter = font;
export const JetBrains_Mono = font;
export const Nunito = font;
