import { forwardRef, type ComponentProps, type InputHTMLAttributes } from "react";
import "@/styles/controls.css";

export { FormField } from "./form-field";

type NativeInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size">;

export const Input = forwardRef<HTMLInputElement, NativeInputProps>(function Input(
  { className = "", ...props },
  ref,
) {
  return <input ref={ref} className={`ui-control ui-control--input ${className}`.trim()} {...props} />;
});

export const NumberInput = forwardRef<HTMLInputElement, Omit<NativeInputProps, "type">>(function NumberInput(
  { className = "", ...props },
  ref,
) {
  return <input ref={ref} type="number" className={`ui-control ui-control--number ${className}`.trim()} {...props} />;
});

export const Select = forwardRef<HTMLSelectElement, ComponentProps<"select">>(function Select(
  { className = "", ...props },
  ref,
) {
  return <select ref={ref} className={`ui-control ui-control--select ${className}`.trim()} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, ComponentProps<"textarea">>(function Textarea(
  { className = "", ...props },
  ref,
) {
  return <textarea ref={ref} className={`ui-control ui-control--textarea ${className}`.trim()} {...props} />;
});

export const Checkbox = forwardRef<HTMLInputElement, Omit<NativeInputProps, "type">>(function Checkbox(
  { className = "", ...props },
  ref,
) {
  return <input ref={ref} type="checkbox" className={`ui-checkbox ${className}`.trim()} {...props} />;
});
