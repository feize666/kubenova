jest.mock('@kubernetes/client-node', () => ({}));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ResourcesController } from './resources.controller';

describe('ResourcesController namespace resource policies', () => {
  const request = {
    user: { user: { id: 'operator-1', role: 'cluster-operator' } },
  };

  function createController(
    options: { denyCluster?: boolean; denyNamespace?: boolean } = {},
  ) {
    const resourcesService = {
      getNamespaceResourcePolicies: jest.fn().mockResolvedValue({
        clusterId: 'cluster-a',
        namespace: 'apps',
        limitRanges: [],
        quotas: [],
        timestamp: 'now',
      }),
    };
    const clusterAccessService = {
      assertCanRead: options.denyCluster
        ? jest
            .fn()
            .mockRejectedValue(new ForbiddenException('cluster access denied'))
        : jest.fn().mockResolvedValue(undefined),
      listAccessibleClusterIds: jest
        .fn()
        .mockResolvedValue(options.denyNamespace ? [] : ['cluster-a']),
    };
    const authorizationService = {
      authorize: jest.fn().mockResolvedValue({
        allowed: !options.denyNamespace,
        reasonCode: 'GRANT_NOT_FOUND',
      }),
    };
    const ControllerConstructor = ResourcesController as unknown as new (
      ...args: unknown[]
    ) => ResourcesController;
    const controller = new ControllerConstructor(
      resourcesService,
      {},
      {},
      clusterAccessService,
      authorizationService,
      { resolve: jest.fn().mockResolvedValue('namespace-uid') },
    ) as unknown as ResourcesController & {
      namespaceResourcePolicies: (
        req: typeof request,
        query: { clusterId?: string; namespace?: string },
      ) => Promise<unknown>;
    };
    return {
      controller,
      resourcesService,
      clusterAccessService,
      authorizationService,
    };
  }

  it('requires cluster and namespace before authorization or reading', async () => {
    const harness = createController();
    await expect(
      harness.controller.namespaceResourcePolicies(request, {
        namespace: 'apps',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      harness.controller.namespaceResourcePolicies(request, {
        clusterId: 'cluster-a',
        namespace: ' ',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(harness.clusterAccessService.assertCanRead).not.toHaveBeenCalled();
    expect(
      harness.resourcesService.getNamespaceResourcePolicies,
    ).not.toHaveBeenCalled();
  });

  it('reads policies for the normalized, authorized namespace', async () => {
    const harness = createController();
    const response = await harness.controller.namespaceResourcePolicies(
      request,
      { clusterId: ' cluster-a ', namespace: ' apps ' },
    );
    expect(response).toEqual({
      clusterId: 'cluster-a',
      namespace: 'apps',
      limitRanges: [],
      quotas: [],
      timestamp: 'now',
    });
    expect(harness.clusterAccessService.assertCanRead).toHaveBeenCalledWith(
      request.user.user,
      'cluster-a',
    );
    expect(
      harness.resourcesService.getNamespaceResourcePolicies,
    ).toHaveBeenCalledWith('cluster-a', 'apps');
  });

  it('does not read policies if cluster access is denied', async () => {
    const harness = createController({ denyCluster: true });
    await expect(
      harness.controller.namespaceResourcePolicies(request, {
        clusterId: 'cluster-a',
        namespace: 'apps',
      }),
    ).rejects.toThrow('cluster access denied');
    expect(
      harness.resourcesService.getNamespaceResourcePolicies,
    ).not.toHaveBeenCalled();
  });

  it('does not disclose policies if namespace authorization is denied', async () => {
    const harness = createController({ denyNamespace: true });
    await expect(
      harness.controller.namespaceResourcePolicies(request, {
        clusterId: 'cluster-a',
        namespace: 'apps',
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(harness.authorizationService.authorize).toHaveBeenCalledTimes(1);
    expect(
      harness.resourcesService.getNamespaceResourcePolicies,
    ).not.toHaveBeenCalled();
  });
});
