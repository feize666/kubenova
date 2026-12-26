jest.mock('@kubernetes/client-node', () => ({
  KubernetesObjectApi: {
    makeApiClient: jest.fn((kc: { __api?: unknown }) => kc.__api),
  },
}));

import { ResourcesService } from './resources.service';

describe('ResourcesService namespace resource policies', () => {
  function createService(itemsByKind: Record<string, unknown[]>) {
    const list = jest.fn(
      (_apiVersion: string, kind: string, namespace: string) => ({
        items: itemsByKind[kind] ?? [],
        namespace,
      }),
    );
    const service = new ResourcesService(
      {
        getKubeconfig: jest.fn().mockResolvedValue('fixture-kubeconfig'),
      } as never,
      {
        assertClusterOnlineForRead: jest.fn().mockResolvedValue(undefined),
      } as never,
      { createClient: jest.fn().mockReturnValue({ __api: { list } }) } as never,
      {} as never,
    );
    (service as unknown as { makeObjectClient: jest.Mock }).makeObjectClient =
      jest.fn().mockResolvedValue({ list });
    return { service, list };
  }

  it('returns complete policy objects from the requested namespace only', async () => {
    const limitRange = {
      apiVersion: 'v1',
      kind: 'LimitRange',
      metadata: { name: 'bounds', namespace: 'apps' },
      spec: { limits: [{ type: 'Container', max: { cpu: '2' } }] },
    };
    const quota = {
      apiVersion: 'v1',
      kind: 'ResourceQuota',
      metadata: { name: 'compute', namespace: 'apps' },
      spec: { hard: { pods: '10' } },
      status: { used: { pods: '3' } },
    };
    const { service, list } = createService({
      LimitRange: [
        limitRange,
        { kind: 'LimitRange', metadata: { name: 'other', namespace: 'other' } },
      ],
      ResourceQuota: [quota],
    });

    const result = await service.getNamespaceResourcePolicies(
      ' cluster-a ',
      ' apps ',
    );

    expect(result).toMatchObject({
      clusterId: 'cluster-a',
      namespace: 'apps',
      limitRanges: [limitRange],
      quotas: [quota],
    });
    expect(result.timestamp).toEqual(expect.any(String));
    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledWith('v1', 'LimitRange', 'apps');
    expect(list).toHaveBeenCalledWith('v1', 'ResourceQuota', 'apps');
  });

  it('returns empty arrays when no namespace policies exist', async () => {
    const { service } = createService({});
    await expect(
      service.getNamespaceResourcePolicies('cluster-a', 'apps'),
    ).resolves.toMatchObject({
      clusterId: 'cluster-a',
      namespace: 'apps',
      limitRanges: [],
      quotas: [],
    });
  });
});
