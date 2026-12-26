import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { useProjects } from "../state/entities";
import { addAgentTab, addTerminalTab } from "./cockpitNavigation";
import { readCockpitState, useCockpitStore } from "./cockpitStore";
import { COCKPIT_TEMPLATES, type CockpitTemplateId } from "./cockpitTemplates";

const NO_TOPIC = "__none__";

export function NewWorkspaceDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly defaultTopicId?: string | null;
}) {
  const router = useRouter();
  const projects = useProjects().filter((project) => !project.isScratch);
  const topics = useCockpitStore((state) => state.topics);
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [topicId, setTopicId] = useState<string>(props.defaultTopicId ?? NO_TOPIC);
  const [template, setTemplate] = useState<CockpitTemplateId>("agent-terminal");

  const project =
    projects.find((candidate) => `${candidate.environmentId}:${candidate.id}` === projectKey) ??
    projects[0] ??
    null;

  const create = async () => {
    if (project === null) return;
    const workspaceId = readCockpitState().addWorkspace({
      name: name.trim() || project.title,
      topicId: topicId === NO_TOPIC ? null : topicId,
      environmentId: project.environmentId,
      projectId: project.id,
      cwd: project.workspaceRoot,
    });
    props.onOpenChange(false);
    setName("");
    const workspace = () =>
      readCockpitState().workspaces.find((candidate) => candidate.id === workspaceId);
    const plan = COCKPIT_TEMPLATES.find((candidate) => candidate.id === template);
    for (const terminal of plan?.terminals ?? []) {
      const current = workspace();
      if (current) addTerminalTab(router, current, { ...terminal, activate: false });
    }
    const current = workspace();
    if (!current) return;
    if (plan?.agent ?? true) {
      await addAgentTab(router, current);
    } else if (current.tabs[0]) {
      readCockpitState().setActiveTab(current.id, current.tabs[0].id);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Add a project first: a workspace opens its agents and terminals in a project folder.
              </p>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label>Project</Label>
                  <Select
                    value={project ? `${project.environmentId}:${project.id}` : ""}
                    onValueChange={(value) => setProjectKey(value)}
                  >
                    <SelectTrigger aria-label="Project">
                      <SelectValue>{project?.title ?? "Choose a project"}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="start" alignItemWithTrigger={false}>
                      {projects.map((candidate) => (
                        <SelectItem
                          key={`${candidate.environmentId}:${candidate.id}`}
                          value={`${candidate.environmentId}:${candidate.id}`}
                        >
                          <span className="flex flex-col">
                            <span>{candidate.title}</span>
                            <span className="font-mono text-xs text-muted-foreground" dir="ltr">
                              {candidate.workspaceRoot}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Name</Label>
                  <Input
                    value={name}
                    placeholder={project?.title ?? "Workspace"}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void create();
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Topic</Label>
                  <Select value={topicId} onValueChange={(value) => setTopicId(value ?? NO_TOPIC)}>
                    <SelectTrigger aria-label="Topic">
                      <SelectValue>
                        {topics.find((topic) => topic.id === topicId)?.name ?? "No topic"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="start" alignItemWithTrigger={false}>
                      <SelectItem value={NO_TOPIC}>No topic</SelectItem>
                      {topics.map((topic) => (
                        <SelectItem key={topic.id} value={topic.id}>
                          {topic.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Start with</Label>
                  <Select
                    value={template}
                    onValueChange={(value) => setTemplate(value as CockpitTemplateId)}
                  >
                    <SelectTrigger aria-label="Start with">
                      <SelectValue>
                        {COCKPIT_TEMPLATES.find((candidate) => candidate.id === template)?.label}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="start" alignItemWithTrigger={false}>
                      {COCKPIT_TEMPLATES.map((candidate) => (
                        <SelectItem key={candidate.id} value={candidate.id}>
                          <span className="flex flex-col">
                            <span>{candidate.label}</span>
                            <span className="text-xs text-muted-foreground">
                              {candidate.description}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={project === null} onClick={() => void create()}>
            Create
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
