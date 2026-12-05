def http_points(artifacts, expected):
    def obs(url, method='GET', mode='preview'): return artifacts[f'{mode} {method} {url}']
    def matches(url, suffix):
        return obs(url)['status'] == 200 and obs(url)['sha256'] == expected[suffix]
    alias = '/icons.html'; old = '/session-icons-prototype.html'
    return [obs(alias)['status']==200, matches(alias,'html'), obs(alias)['type']=='text/html; charset=utf-8',
            matches(alias+'?view=phone','html'), matches(old,'html'),
            all(matches('/session-icons-prototype.'+ext,ext) for ext in ['css','js']),
            all(obs(u,mode='production')['status']==404 for u in [alias,old]),
            obs(alias,'POST')['status']==404 and obs('/unknown.html')['status']==404]
