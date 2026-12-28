import { ArrowLeft } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";

export function HomeReturnLink({ className }: { className?: string }) {
  return (
    <Button asChild variant="outline" className={className}>
      <Link to="/">
        <ArrowLeft size={16} aria-hidden="true" />
        返回首页
      </Link>
    </Button>
  );
}
