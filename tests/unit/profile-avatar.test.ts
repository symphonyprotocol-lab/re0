/** The profile photo's initials (设置 · 个人资料): whole characters, the same in the sent HTML and in the browser. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { messages } from '@/i18n';
import { ProfileAvatar } from '@/components/settings/profile-avatar';

const FAMILY = '👨‍👩‍👧';

function render(name: string) {
  return renderToStaticMarkup(
    createElement(I18nProvider, { locale: 'zh', t: messages('zh'), children: createElement(ProfileAvatar, { name, value: null, onChange: () => undefined, onCropping: () => undefined }) }),
  );
}

describe('the profile photo without a picture', () => {
  it.each([
    ['Yu Zhao', 'YZ'], ['yuzhao', 'YU'], ['Lin Wei Ming', 'LM'], ['李伟', '李伟'], ['李 伟', '李伟'], ['Jean-Luc Picard', 'JP'], ['A', 'A'], ['', 'R'],
  ])('shows an ordinary name’s initials as before: %j', (name, expected) => {
    expect(render(name)).toContain(`>${expected}<`);
  });

  it.each([
    ['🧪 Lab', '🧪L'], ['🧪 Lab Notebook', '🧪N'], ['Lab 🧪', 'L🧪'], [`${FAMILY} Ann Lee`, `${FAMILY}L`], ['🇸🇬 SG', '🇸🇬S'], ['👍🏽 Yes', '👍🏽Y'], ['👍🏽x', '👍🏽X'],
  ])('never splits an emoji: %j', (name, expected) => {
    const html = render(name);
    expect(html).toContain(`>${expected}<`);
    /* Half an emoji does not survive being sent as UTF-8. */
    expect(Buffer.from(html, 'utf8').toString('utf8')).toBe(html);
  });
});
