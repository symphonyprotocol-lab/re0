'use client';

import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { stripLocale } from '@/i18n/paths';

interface NavLink {
  href: string;
  label: string;
  /** Other paths that belong to this item (prototype: checkout marks 价格与购买, a public Ree 发现 Ree). */
  also?: string[];
}

function under(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The site's page links, current one marked; site.css moves them to a second row of three on a phone (prototype navigation.css). */
export function SiteNav({ links, label }: { links: NavLink[]; label: string }) {
  /* `/en/pricing` is 价格与购买 too (i18n/paths.ts). */
  const pathname = stripLocale(usePathname());
  return (
    <nav aria-label={label}>
      {links.map((link) => {
        const current =
          link.href === '/' ? pathname === '/' : [link.href, ...(link.also ?? [])].some((href) => under(pathname, href));
        return (
          <Link key={link.href} href={link.href} aria-current={current ? 'page' : undefined}>
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}

interface SignInLinkProps {
  label: string;
  className?: string;
  /** In a menu: `menuitem`. */
  role?: string;
  /** Before the label. */
  icon?: ReactNode;
}

function ReturningSignIn({ label, className, role, icon }: SignInLinkProps) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const here = pathname + (search ? `?${search}` : '');
  const href = stripLocale(pathname) === '/' ? '/login' : `/login?returnTo=${encodeURIComponent(here)}`;
  return (
    <Link rel="nofollow" href={href} role={role} className={className}>
      {icon}
      {icon ? <span>{label}</span> : label}
    </Link>
  );
}

/** 登录 that comes back to this page, query included (prototype public-dot.js: "登录回跳也保留此上下文"). */
export function SignInLink({ className = 'btn-secondary', ...rest }: SignInLinkProps) {
  const { label, role, icon } = rest;
  return (
    <Suspense
      fallback={
        <Link rel="nofollow" href="/login" role={role} className={className}>
          {icon}
          {icon ? <span>{label}</span> : label}
        </Link>
      }
    >
      <ReturningSignIn {...rest} className={className} />
    </Suspense>
  );
}
