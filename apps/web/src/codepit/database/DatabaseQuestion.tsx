import { databaseConfirmName } from "@codepit/contracts/codepitDatabase";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { useDatabaseQuestion } from "./databaseClient";

/** Asks before something risky. Production wants its database's name typed. */
export function DatabaseQuestion() {
  const question = useDatabaseQuestion((state) => state.question);
  const [typed, setTyped] = useState("");
  const answer = (value: string | null) => {
    setTyped("");
    question?.resolve(value);
  };
  if (question === null) return null;
  const { connection } = question;
  const name = databaseConfirmName(connection);
  const production = connection.label === "production";
  const ready = !production || typed === name;
  return (
    <Dialog open onOpenChange={(open) => !open && answer(null)}>
      <DialogPopup className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) answer(production ? typed : "yes");
          }}
        >
          <DialogHeader>
            <DialogTitle>{question.title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3 text-sm">
              <ul className="flex flex-col gap-1.5">
                {question.risks.map((risk) => (
                  <li key={risk} className="flex items-start gap-2">
                    <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                    {risk}
                  </li>
                ))}
              </ul>
              {production ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="database-name">
                    <span>
                      This is production. Type <strong>{name}</strong> to go on.
                    </span>
                  </Label>
                  <Input
                    id="database-name"
                    autoFocus
                    autoComplete="off"
                    value={typed}
                    onChange={(event) => setTyped(event.currentTarget.value)}
                  />
                </div>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" onClick={() => answer(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={!ready}>
              {question.action}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
