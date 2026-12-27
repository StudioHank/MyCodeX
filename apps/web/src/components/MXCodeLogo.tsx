import { APP_BASE_NAME } from "~/branding";
export function MXCodeLogo({ className = "w-36" }: { readonly className?: string }) {
  return (
    <span className={className}>
      <img className="block w-full dark:hidden" src="/MXCode-Light.svg" alt={APP_BASE_NAME} />
      <img className="hidden w-full dark:block" src="/MXCode-Dark.svg" alt={APP_BASE_NAME} />
    </span>
  );
}

export function MXCodeBrand() {
  return (
    <div className="flex flex-col gap-2">
      <MXCodeLogo className="w-44" />
      {/* oxlint-disable-next-line mxcode/no-untranslated-copy -- bilingual brand slogan */}
      <span className="text-sm text-muted-foreground">Think it. Build it. 所想，即所创。</span>
    </div>
  );
}
