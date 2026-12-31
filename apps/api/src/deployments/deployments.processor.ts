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
  archiveKey?: string | null;
}

const BUILD_HARD_TIMEOUT_MS = Number(
  process.env.BUILD_HARD_TIMEOUT_MS || 10 * 60 * 1000,
);

@Processor('builds', {
  concurrency: 2,
  lockDuration: 120_000,
  stalledInterval: 30_000,
})
export class DeploymentsProcessor extends WorkerHost {
  constructor(private readonly deploymentsService: DeploymentsService) {
    super();
  }

  async process(job: Job<BuildJobData>): Promise<void> {
    const { projectId, deploymentId, branch, gitToken } = job.data;
    const controller = new AbortController();
    const maxAttempts = Math.max(1, job.opts?.attempts || 1);
    const attempt = (job.attemptsMade || 0) + 1;

    let timeoutHandle: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        controller.abort();
        reject(new Error('Build interrupted or timed out after 10 minutes'));
      }, BUILD_HARD_TIMEOUT_MS);
    });

    try {
      await Promise.race([
        this.deploymentsService.executeBuildJob(
          projectId,
          deploymentId,
          branch,
          gitToken,
          controller.signal,
          { attempt, maxAttempts },
        ),
        timeoutPromise,
      ]);
    } catch (err: any) {
      if (err?.message?.includes('timed out after 10 minutes')) {
        // Only terminally fail the deployment on the last attempt; earlier
        // attempts are retried by BullMQ and must stay QUEUED.
        if (attempt >= maxAttempts) {
          await this.deploymentsService.markBuildTimedOut(deploymentId);
        }
      }
      throw err;
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }
}
