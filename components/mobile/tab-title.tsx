import type { ReactNode } from "react";

/**
 * A phone tab's title on its top line (Kirby's I4, 2026-12-29): the tab's
 * own small icon, its name in regular weight, then a grey second word for
 * where you are inside it ("· 12", "· New chat"). Built like Today's
 * calendar tile and weekday, so every tab's line starts the same way: the
 * icon is the tile's 18px, the gap and the type are the weekday's.
 *
 * `place` follows a "·"; with `slot`, it is drawn as given, "·" and all, so
 * a slot can fill it later (the Braindump's count comes from inside its
 * list), and an empty one hides.
 */
export function TabTitle({
  icon,
  name,
  place,
  slot = false,
}: {
  icon?: ReactNode;
  /** The words, or the item page's type switch standing in for them. */
  name: ReactNode;
  place?: ReactNode;
  slot?: boolean;
}) {
  return (
    <span
      data-testid="tab-title"
      className="flex min-w-0 items-center gap-1.5 text-[15px] leading-5 font-normal text-foreground"
    >
      {icon != null && (
        <span
          aria-hidden
          className="flex size-[18px] flex-none items-center justify-center [&>svg]:size-[18px]"
        >
          {icon}
        </span>
      )}
      <span className="flex-none">{name}</span>
      {place != null && (
        <span
          data-testid="tab-title-place"
          className="flex min-w-0 items-center text-muted-foreground empty:hidden"
        >
          {slot ? (
            place
          ) : (
            <>
              <span aria-hidden className="mr-1.5 flex-none">
                ·
              </span>
              {typeof place === "string" ? (
                <span className="min-w-0 truncate">{place}</span>
              ) : (
                place
              )}
            </>
          )}
        </span>
      )}
    </span>
  );
}
