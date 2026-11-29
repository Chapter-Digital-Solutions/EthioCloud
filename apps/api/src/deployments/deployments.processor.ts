import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { DeploymentsService } from './deployments.service';

export interface BuildJobData {
  projectId: string;
  deploymentId: string;
  branch: string;
  gitToken?: string | null;
  environment?: string;
  prNumber?: number;
}

@Processor('builds', { concurrency: 2 })
export class DeploymentsProcessor extends WorkerHost {
  constructor(private readonly deploymentsService: DeploymentsService) {
    super();
  }

  async process(job: Job<BuildJobData>): Promise<void> {
    const { projectId, deploymentId, branch, gitToken } = job.data;
    await this.deploymentsService.executeBuildJob(projectId, deploymentId, branch, gitToken);
  }
}
