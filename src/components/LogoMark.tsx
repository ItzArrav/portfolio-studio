export default function LogoMark({ className = "brand-mark" }: { className?: string }) {
  return (
    <span className={`${className} has-logo`} aria-hidden="true">
      <img src="/logo-mark.png" alt="" />
    </span>
  );
}
