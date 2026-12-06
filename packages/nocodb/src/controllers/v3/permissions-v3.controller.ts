import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PermissionSetV3Type } from 'nocodb-sdk';
import { GlobalGuard } from '~/guards/global/global.guard';
import { Acl } from '~/middlewares/extract-ids/extract-ids.middleware';
import { MetaApiLimiterGuard } from '~/guards/meta-api-limiter.guard';
import { TenantContext } from '~/decorators/tenant-context.decorator';
import { NcContext, NcRequest } from '~/interface/config';
import { PermissionsV3Service } from '~/services/v3/permissions-v3.service';
import { PREFIX_APIV3_METABASE } from '~/constants/controllers';

@Controller()
@UseGuards(MetaApiLimiterGuard, GlobalGuard)
export class PermissionsV3Controller {
  constructor(private readonly permissionsV3Service: PermissionsV3Service) {}

  @Get(`${PREFIX_APIV3_METABASE}/permissions`)
  @Acl('permissionList')
  async permissionList(
    @TenantContext() context: NcContext,
    @Query('tableId') tableId?: string,
    @Query('entity') entity?: string,
  ) {
    return await this.permissionsV3Service.permissionList(context, {
      tableId,
      entity,
    });
  }

  @Put(`${PREFIX_APIV3_METABASE}/permissions`)
  @HttpCode(200)
  @Acl('permissionSet')
  async permissionSet(
    @TenantContext() context: NcContext,
    @Body() body: PermissionSetV3Type,
    @Req() req: NcRequest,
  ) {
    return await this.permissionsV3Service.permissionSet(context, {
      body,
      req,
    });
  }

  @Delete(`${PREFIX_APIV3_METABASE}/permissions/:permissionId`)
  @Acl('permissionDelete')
  async permissionDelete(
    @TenantContext() context: NcContext,
    @Param('permissionId') permissionId: string,
    @Req() req: NcRequest,
  ) {
    return await this.permissionsV3Service.permissionDelete(context, {
      permissionId,
      req,
    });
  }
}
