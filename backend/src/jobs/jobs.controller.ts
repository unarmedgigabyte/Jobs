import { Controller, Get, Post, Query } from '@nestjs/common';
import { JobsService } from './jobs.service';

@Controller('api/jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Get()
  async getJobs(
    @Query('location') location?: string,
    @Query('title') title?: string,
    @Query('limit') limit?: string,
  ) {
    return this.jobsService.getJobs({
      location,
      title,
      limit: limit ? parseInt(limit, 10) : 50,
    });
  }

  @Post('discover')
  async triggerDiscovery() {
    return this.jobsService.triggerDiscovery();
  }
}
