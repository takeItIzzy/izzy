import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RightDrawerExpandButton } from '../RightDrawerShellContext';
import { WorkbenchShell } from '../WorkbenchShell';

function renderShell(overrides: Partial<Parameters<typeof WorkbenchShell>[0]> = {}) {
  return renderToStaticMarkup(
    <WorkbenchShell
      sidebar={<div>sidebar-content</div>}
      sidebarOpen={true}
      header={<div>header-content</div>}
      main={<div>main-content</div>}
      rightDrawer={<div>drawer-content</div>}
      rightDrawerOpen={true}
      rightDrawerWidth={440}
      onResizeRightDrawer={() => {}}
      {...overrides}
    />,
  );
}

describe('WorkbenchShell', () => {
  it('renders both panels open with expected widths, resize separator, and interactive state', () => {
    const html = renderShell();

    expect(html).toMatch(/<div[^>]*data-sidebar-shell="left"[^>]*>/);
    const leftTag = html.match(/<div[^>]*data-sidebar-shell="left"[^>]*>/)?.[0] ?? '';
    expect(leftTag).toContain('data-state="open"');
    expect(leftTag).toContain('style="width:248px"');
    expect(leftTag).not.toContain('inert');
    expect(leftTag).not.toContain('aria-hidden');

    const rightTag = html.match(/<aside[^>]*data-drawer-shell="right"[^>]*>/)?.[0] ?? '';
    expect(rightTag).toContain('data-state="open"');
    expect(rightTag).toContain('style="width:440px"');
    expect(rightTag).not.toContain('inert');
    expect(rightTag).not.toContain('aria-hidden');

    expect(html).toContain('role="separator"');
    const mainTag = html.match(/<main[^>]*>/)?.[0] ?? '';
    expect(mainTag).not.toContain('translate-x-0');
    const rightInnerTag =
      html.match(
        /<aside[^>]*data-drawer-shell="right"[^>]*>.*?<div[^>]*style="width:100%[^"]*"[^>]*>/,
      )?.[0] ?? '';
    expect(rightInnerTag).not.toBe('');
    expect(rightInnerTag).not.toContain('translate-x-0');
    const shellTag = html.match(/<div[^>]*class="[^"]*ds-workbench-shell[^"]*"[^>]*>/)?.[0] ?? '';
    expect(shellTag).toContain('overflow-clip');
    expect(shellTag).not.toContain('overflow-hidden');
  });

  it('collapses left sidebar outer slot to 0px while preserving inner 248px width', () => {
    const html = renderShell({ sidebarOpen: false });

    const leftMatch = html.match(/(<div[^>]*data-sidebar-shell="left"[^>]*>)(<div[^>]*>)/);
    expect(leftMatch).not.toBeNull();
    const [, leftOuterTag, leftInnerHtml] = leftMatch!;
    expect(leftOuterTag).toContain('data-state="closed"');
    expect(leftOuterTag).toContain('style="width:0px"');
    expect(leftOuterTag).toContain('inert=""');
    expect(leftOuterTag).toContain('aria-hidden="true"');
    expect(leftInnerHtml).toContain('style="width:248px"');
    expect(leftInnerHtml).toContain('-translate-x-2.5');
  });

  it('collapses right drawer without keep-alive to 0px, marks inert and invisible, and omits separator', () => {
    const html = renderShell({ rightDrawerOpen: false, rightDrawerKeepAlive: false });

    const rightMatch = html.match(/(<aside[^>]*data-drawer-shell="right"[^>]*>)(<div[^>]*>)/);
    expect(rightMatch).not.toBeNull();
    const [, rightOuterTag, rightInnerTag] = rightMatch!;
    expect(rightOuterTag).toContain('data-state="closed"');
    expect(rightOuterTag).toContain('style="width:0px"');
    expect(rightOuterTag).toContain('inert=""');
    expect(rightOuterTag).toContain('aria-hidden="true"');
    expect(rightInnerTag).toContain('style="width:440px"');
    expect(rightInnerTag).toContain('invisible');
    expect(html).not.toContain('role="separator"');
  });

  it('keeps right drawer mounted behind host UI when closed with keep-alive enabled', () => {
    const html = renderShell({ rightDrawerOpen: false, rightDrawerKeepAlive: true });

    const rightMatch = html.match(/(<aside[^>]*data-drawer-shell="right"[^>]*>)(<div[^>]*>)/);
    expect(rightMatch).not.toBeNull();
    const [, rightOuterTag, rightInnerTag] = rightMatch!;
    expect(rightOuterTag).toContain('style="width:0px"');
    expect(rightOuterTag).toContain('inert=""');
    expect(rightOuterTag).toContain('aria-hidden="true"');
    expect(rightInnerTag).toContain('fixed');
    expect(rightInnerTag).toContain('top-2.5');
    expect(rightInnerTag).toContain('right-2.5');
    expect(rightInnerTag).toContain('bottom-2.5');
    expect(rightInnerTag).toContain('-z-10');
    expect(rightInnerTag).toContain('opacity-0');
    expect(rightInnerTag).toContain('translate-x-2.5');
    expect(rightInnerTag).not.toContain('invisible');
    expect(rightInnerTag).not.toContain('h-full');
    expect(html).not.toContain('role="separator"');
  });

  it('collapses main shell and keeps resize separator and expand button when mainCollapsed is true', () => {
    const html = renderShell({
      mainCollapsed: true,
      sidebarOpen: false,
      isDesktop: true,
      expandMainLabel: '展开对话区域',
      onMainCollapsedChange: () => {},
      rightDrawer: (
        <div>
          <RightDrawerExpandButton variant="floating" />
          <span>drawer-content</span>
        </div>
      ),
    });

    const mainTag = html.match(/<div[^>]*data-main-shell="center"[^>]*>/)?.[0] ?? '';
    expect(mainTag).toContain('data-state="collapsed"');
    expect(mainTag).toContain('inert=""');
    expect(mainTag).toContain('aria-hidden="true"');
    expect(mainTag).toContain('grow-0');

    const rightTag = html.match(/<aside[^>]*data-drawer-shell="right"[^>]*>/)?.[0] ?? '';
    expect(rightTag).toContain('data-main-collapsed="true"');
    expect(rightTag).toContain('grow');
    expect(rightTag).toContain('ml-0');
    expect(html).toContain('role="separator"');
    expect(html).toContain('data-expand-main-button=""');
    expect(html).toContain('aria-label="展开对话区域"');
    expect(html).toContain('left-[74px]');
  });

  it('keeps main shell open if mainCollapsed is true while rightDrawerOpen is false', () => {
    const html = renderShell({
      rightDrawerOpen: false,
      mainCollapsed: true,
      rightDrawer: <RightDrawerExpandButton />,
    });

    const mainTag = html.match(/<div[^>]*data-main-shell="center"[^>]*>/)?.[0] ?? '';
    expect(mainTag).toContain('data-state="open"');
    expect(mainTag).not.toContain('inert=""');
    expect(mainTag).not.toContain('aria-hidden');
    expect(html).not.toContain('data-expand-main-button=""');
  });

  it('renders open drawer with separator and accepts onCloseRightDrawer', () => {
    const html = renderShell({
      rightDrawerOpen: true,
      onCloseRightDrawer: () => {},
    });

    const rightTag = html.match(/<aside[^>]*data-drawer-shell="right"[^>]*>/)?.[0] ?? '';
    expect(rightTag).toContain('data-state="open"');
    expect(rightTag).not.toContain('inert');
    expect(html).toContain('role="separator"');
  });
});
