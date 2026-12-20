import { Link } from "react-router-dom";
import { SearchX } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { Button } from "@/components/ui/button";

export default function NotFound({ what = "Page" }: { what?: string }) {
  return (
    <EmptyState
      className="mt-16"
      icon={SearchX}
      title={`${what} not found`}
      description={what === "Page" ? "The page you’re looking for doesn’t exist." : `This ${what.toLowerCase()} doesn’t exist, or it’s hidden because Demo Mode is off.`}
      action={<Button asChild><Link to="/">Back to Overview</Link></Button>}
    />
  );
}
