import { component } from "./component.ts";
import { serve } from "./kit/server.ts";

const port = Number(process.env.PORT ?? 8080);
serve(component, port).on("listening", () => console.log(`${component.descriptor.title} (${component.descriptor.name}) on http://localhost:${port}`));
