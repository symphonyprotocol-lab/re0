import { Nunito } from 'next/font/google';
import './kit.css';

/*
 * The new design's font: English and numbers in Nunito, Chinese in the
 * system's. One variable file covers 500-900. Only what imports this module
 * loads it, so the console and the old sign-in page do not.
 */
const nunito = Nunito({ subsets: ['latin'], variable: '--font-nunito', display: 'swap' });

/**
 * The class of a new-design root: a page, the site's header and footer, a
 * dialog. Everything in components/ui/kit must be inside one. Put it on
 * the outermost element that is new, never around an old page.
 */
export const UI_ROOT = `ui ${nunito.variable}`;
