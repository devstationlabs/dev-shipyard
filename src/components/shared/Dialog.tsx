import type { MouseEventHandler, ReactNode } from "react";
import { useDialog } from "@/hooks/useDialog";

/**
 * The element that holds a modal's content, with everything useDialog gives
 * it: role, name, focus kept inside, Escape, focus returned on close. For a
 * modal that is rendered conditionally inline, where calling the hook itself
 * would break the rules of hooks.
 *
 * Named by `label`, or by the element whose id is `labelledBy`.
 */
export function DialogPanel({
  onClose,
  id,
  label,
  labelledBy,
  className = "",
  as: As = "div",
  onClick,
  children,
}: {
  onClose?: () => void;
  id?: string;
  label?: string;
  labelledBy?: string;
  className?: string;
  as?: "div" | "aside" | "section";
  onClick?: MouseEventHandler<HTMLElement>;
  children: ReactNode;
}) {
  const { dialogProps } = useDialog({ onClose });
  return (
    <As
      {...dialogProps}
      id={id}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      className={`${className} focus:outline-none`}
      onClick={onClick}
    >
      {children}
    </As>
  );
}
