type PageIntroProps = {
  description: string;
  children?: React.ReactNode;
};

export function PageIntro({ description, children }: PageIntroProps) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
      <p className="max-w-3xl text-sm text-muted-foreground">{description}</p>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}
