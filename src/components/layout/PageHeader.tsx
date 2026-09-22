export function PageHeader({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <header className="mb-10">
      <h1 className="font-display text-3xl text-ink md:text-4xl">{title}</h1>
      {description && (
        <p className="mt-2 max-w-[60ch] text-slate">{description}</p>
      )}
    </header>
  );
}
