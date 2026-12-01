import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const appSource = readFileSync(resolve(root, "client/src/App.tsx"), "utf8");
const guide = readFileSync(resolve(root, "AGENTS.md"), "utf8");
const catalog = readFileSync(resolve(root, "standard-library/README.md"), "utf8");
const modalGuide = readFileSync(resolve(root, "standard-library/components/modal/README.md"), "utf8");
const comboboxGuide = readFileSync(resolve(root, "standard-library/components/combobox/README.md"), "utf8");
const comboboxSource = readFileSync(resolve(root, "client/src/combobox.tsx"), "utf8");
const photoCropperGuide = readFileSync(resolve(root, "standard-library/components/photo-cropper/README.md"), "utf8");
const photoCropperSource = readFileSync(resolve(root, "client/src/photo-cropper.tsx"), "utf8");
const mediaViewerGuide = readFileSync(resolve(root, "standard-library/components/fullscreen-media-viewer/README.md"), "utf8");
const mediaViewerSource = readFileSync(resolve(root, "client/src/fullscreen-media-viewer.tsx"), "utf8");
const navigationDrawerGuide = readFileSync(resolve(root, "standard-library/components/navigation-drawer/README.md"), "utf8");
const navigationDrawerSource = readFileSync(resolve(root, "client/src/navigation-drawer.tsx"), "utf8");
const navigationDrawerSwipeSource = readFileSync(resolve(root, "client/src/navigation-drawer-swipe.ts"), "utf8");
const versionUpdateGuide = readFileSync(resolve(root, "standard-library/components/version-update-toast/README.md"), "utf8");
const versionUpdateSource = readFileSync(resolve(root, "client/src/version-update-toast.tsx"), "utf8");
const versionUpdateIntegration = readFileSync(resolve(root, "client/src/version-update-toast-integration.tsx"), "utf8");
const pullToRefreshGuide = readFileSync(resolve(root, "standard-library/components/pull-to-refresh/README.md"), "utf8");
const pullToRefreshSource = readFileSync(resolve(root, "client/src/pull-to-refresh.tsx"), "utf8");
const attachmentGuide = readFileSync(resolve(root, "standard-library/components/attachment-upload-queue/README.md"), "utf8");
const attachmentSource = readFileSync(resolve(root, "client/src/attachment-upload-queue.tsx"), "utf8");
const filterChipGuide = readFileSync(resolve(root, "standard-library/components/filter-chip-bar/README.md"), "utf8");
const filterChipSource = readFileSync(resolve(root, "client/src/filter-chip-bar.tsx"), "utf8");
const mediaCarouselGuide = readFileSync(resolve(root, "standard-library/components/media-carousel/README.md"), "utf8");
const mediaCarouselSource = readFileSync(resolve(root, "client/src/media-carousel.tsx"), "utf8");
const activityFeedGuide = readFileSync(resolve(root, "standard-library/components/activity-feed/README.md"), "utf8");
const activityFeedSource = readFileSync(resolve(root, "client/src/activity-feed.tsx"), "utf8");
const ownerAccessGuide = readFileSync(resolve(root, "standard-library/components/owner-managed-access/README.md"), "utf8");
const ownerAccessSource = readFileSync(resolve(root, "client/src/owner-managed-access.tsx"), "utf8");

describe("copy-first standard library", () => {
  test("documents stable behavior and intentional customization boundaries", () => {
    expect(guide).toContain("copy-first");
    expect(catalog).toContain("[Modal](./components/modal/README.md)");
    expect(modalGuide).toContain("## Keep standard");
    expect(modalGuide).toContain("## Customize here");
    expect(modalGuide).toContain("client/src/app-modal.tsx");
    expect(catalog).toContain("[Combobox](./components/combobox/README.md)");
    expect(comboboxGuide).toContain("## Keep standard");
    expect(comboboxGuide).toContain("## Customize here");
    expect(catalog).toContain("[Photo Cropper](./components/photo-cropper/README.md)");
    expect(photoCropperGuide).toContain("## Keep standard");
    expect(photoCropperGuide).toContain("## Customize here");
    expect(catalog).toContain("[Fullscreen Media Viewer](./components/fullscreen-media-viewer/README.md)");
    expect(mediaViewerGuide).toContain("## Keep standard");
    expect(mediaViewerGuide).toContain("## Customize here");
    expect(catalog).toContain("[Navigation Drawer](./components/navigation-drawer/README.md)");
    expect(navigationDrawerGuide).toContain("## Keep standard");
    expect(navigationDrawerGuide).toContain("## Customize here");
    expect(catalog).toContain("[Version Update Toast](./components/version-update-toast/README.md)");
    expect(versionUpdateGuide).toContain("## Keep standard");
    expect(versionUpdateGuide).toContain("## Customize here");
    expect(catalog).toContain("[Pull to Refresh](./components/pull-to-refresh/README.md)");
    expect(pullToRefreshGuide).toContain("## Keep standard");
    expect(pullToRefreshGuide).toContain("## Customize here");
    expect(catalog).toContain("[Attachment Upload Queue](./components/attachment-upload-queue/README.md)");
    expect(attachmentGuide).toContain("## Keep standard");
    expect(attachmentGuide).toContain("## Customize here");
    expect(catalog).toContain("[Filter Chip Bar](./components/filter-chip-bar/README.md)");
    expect(filterChipGuide).toContain("## Keep standard");
    expect(filterChipGuide).toContain("## Customize here");
    expect(catalog).toContain("[Media Carousel](./components/media-carousel/README.md)");
    expect(mediaCarouselGuide).toContain("## Keep standard");
    expect(mediaCarouselGuide).toContain("## Customize here");
    expect(catalog).toContain("[Activity Feed](./components/activity-feed/README.md)");
    expect(activityFeedGuide).toContain("## Keep standard");
    expect(activityFeedGuide).toContain("## Customize here");
    expect(catalog).toContain("[Owner-managed access](./components/owner-managed-access/README.md)");
    expect(ownerAccessGuide).toContain("## Keep standard");
    expect(ownerAccessGuide).toContain("## Customize here");
  });

  test("keeps the Combobox source accessible", () => {
    expect(comboboxSource).toContain('role="combobox"');
    expect(comboboxSource).toContain('role="listbox"');
    expect(comboboxSource).toContain('aria-activedescendant');
  });

  test("keeps the Photo Cropper Blob boundary dependency-free", () => {
    expect(photoCropperSource).toContain('Promise<PhotoCropResult>');
    expect(photoCropperSource).not.toContain('fetch(');
    expect(photoCropperGuide).toContain('uploadAvatar(blob)');
  });

  test("keeps the Fullscreen Media Viewer source accessible and dependency-free", () => {
    expect(mediaViewerSource).toContain('role="alert"');
    expect(mediaViewerSource).toContain('aria-label="Close media viewer"');
    expect(mediaViewerSource).not.toContain('fetch(');
    expect(mediaViewerGuide).toContain('onIndexChange={setActive}');
  });

  test("keeps the Navigation Drawer source accessible with swipe handling", () => {
    expect(navigationDrawerSource).toContain('aria-current={item.id === activeId ? "page" : undefined}');
    expect(navigationDrawerSource).toContain('document.body.style.overflow = "hidden"');
    expect(navigationDrawerSwipeSource).toContain('pointercancel');
    expect(navigationDrawerSwipeSource).toContain('data-drawer-swipe-ignore');
    expect(navigationDrawerGuide).toContain('outer 24px');
  });

  test("keeps the Version Update Toast source service-worker-free", () => {
    expect(versionUpdateSource).toContain("visible: boolean");
    expect(versionUpdateIntegration).toContain("onUpdateAvailable(setVisible)");
    expect(versionUpdateSource).not.toContain("navigator.serviceWorker");
    expect(versionUpdateGuide).toContain("No service worker is required");
  });

  test("keeps the Pull to Refresh source marker-free and documented", () => {
    expect(pullToRefreshSource).toContain('onRefresh?: () => void | Promise<void>');
    expect(pullToRefreshSource).not.toContain('LAUNCHER-ONLY');
    expect(pullToRefreshGuide).toContain('overscroll-behavior: contain');
    expect(pullToRefreshGuide).toContain('iOS');
  });

  test("keeps the Attachment Upload Queue source injectable and dependency-free", () => {
    expect(attachmentSource).toContain("uploader: AttachmentUploader");
    expect(attachmentSource).not.toContain("fetch(");
    expect(attachmentSource).not.toContain("LAUNCHER-ONLY");
    expect(attachmentGuide).toContain("AbortSignal");
    expect(attachmentGuide).toContain("iOS");
  });

  test("keeps the Filter Chip Bar source accessible and dependency-free", () => {
    expect(filterChipSource).toContain('role="group"');
    expect(filterChipSource).toContain('aria-pressed={selected}');
    expect(filterChipSource).toContain('env(safe-area-inset-left');
    expect(filterChipSource).not.toContain("fetch(");
    expect(filterChipSource).not.toContain("LAUNCHER-ONLY");
    expect(filterChipGuide).toContain("exclusiveGroup");
    expect(filterChipGuide).toContain("44px");
  });

  test("keeps the Media Carousel source dependency-free and documented", () => {
    expect(mediaCarouselSource).not.toContain("fetch(");
    expect(mediaCarouselSource).not.toContain("LAUNCHER-ONLY");
    expect(mediaCarouselGuide).toContain("activeId={activeId}");
    expect(mediaCarouselGuide).toContain("prefers-reduced-motion");
  });

  test("keeps the Activity Feed source presentational and dependency-free", () => {
    expect(activityFeedSource).toContain("<ol");
    expect(activityFeedSource).toContain("<time");
    expect(activityFeedSource).toContain("pageState");
    expect(activityFeedSource).not.toContain("fetch(");
    expect(activityFeedSource).not.toContain("LAUNCHER-ONLY");
    expect(activityFeedGuide).toContain("onLoadMore={hasNextPage ? loadNextPage : undefined}");
    expect(activityFeedGuide).toContain("relative");
  });

  test("keeps the Owner-managed access demo local-only and dependency-free", () => {
    expect(ownerAccessSource).toContain('Demo only · Fictional people · Nothing is saved or sent');
    expect(ownerAccessSource).not.toContain('fetch(');
    expect(ownerAccessSource).not.toContain('localStorage');
    expect(ownerAccessSource).not.toContain('sessionStorage');
    expect(ownerAccessGuide).toContain('APP_KEYS');
    expect(ownerAccessGuide).toContain('ADMIN_KEY');
    expect(ownerAccessGuide).toContain('atomic');
  });

});
