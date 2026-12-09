export const TitleBar = (props: {
  title: React.ReactNode;
  description?: React.ReactNode;
}) => (
  <div className="mb-8">
    <h1 className="text-2xl font-semibold">{props.title}</h1>

    {props.description && (
      <div className="text-sm font-medium text-muted-foreground">
        {props.description}
      </div>
    )}
  </div>
);
