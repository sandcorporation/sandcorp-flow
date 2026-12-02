import React, { useState, useEffect, useRef, ChangeEvent } from 'react'
import { listDocuments, uploadDocument, updateDocument, deleteDocument, listDocumentChunks, getGraphStatus, rebuildGraph } from '../api'
import type { DocumentOut, ChunkOut } from '../generated/model'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { DOCUMENT_ACCEPT, DOCUMENT_KINDS, uploadErrorMessage } from '../lib/documentUpload'
import { LOAD_FAILED, failureMessage, runAction, settle } from '../lib/failure'
import { useLoad } from '../lib/useLoad'
import LoadError from './LoadError'
import { useRowBusy } from '../lib/useRowBusy'
import { focusSettled } from '../lib/focus'
import InfoTip from './InfoTip'
import { useConfirm } from './ConfirmDialog'

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'success' | 'destructive'> = {
  pending: 'secondary', processing: 'default', ready: 'success', failed: 'destructive',
}
const STATUS_LABEL: Record<string, string> = { pending: '대기 중', processing: '처리 중', ready: '사용 가능', failed: '실패' }
// 지식그래프 상태: 정리 중(저절로 도는 동안)에는 단추가 없다. 이 코드에는 문서를 올린 뒤 저절로 다시 정리하는 길이 없어, 「정리 필요」일 때만 손으로 누른다.
const FRESHNESS_LABEL: Record<string, string> = { fresh: '최신', stale: '정리 필요', rebuilding: '정리 중…' }
const FRESHNESS_VARIANT: Record<string, 'success' | 'secondary' | 'default'> = { fresh: 'success', stale: 'secondary', rebuilding: 'default' }

type ChunkState = ChunkOut[] | 'loading' | { error: string } | undefined

export default function DocumentsTab() {
  const { isRowBusy, runRow } = useRowBusy()
  const { confirm, dialog } = useConfirm()
  const headRef = useRef<HTMLHeadingElement>(null)
  // 첫 목록이 실패하면 「문서가 없습니다」가 아니라 오류와 「다시 시도」(#412). 3초 재조회가 실패해도 지금 목록은 둔다.
  const docList = useLoad<DocumentOut[]>(listDocuments, [])
  const docs = docList.data ?? []
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const pickRef = useRef<HTMLButtonElement>(null) // 「문서 업로드」 단추
  const labelRef = useRef<HTMLInputElement>(null)
  const uploadErrorRef = useRef<HTMLParagraphElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [uploadLabel, setUploadLabel] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editLabel, setEditLabel] = useState('')
  const [expandedChunks, setExpandedChunks] = useState<Record<string, ChunkState>>({})
  const [graphFreshness, setGraphFreshness] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  // 상태 칸 변화(업로드 중… → 사용 가능)를 한 번씩 낭독한다(#500). 주기 재조회에서 값이 같으면 문장을 바꾸지 않아 다시 읽지 않는다.
  const [announce, setAnnounce] = useState('')
  const seenStatus = useRef<Map<string, string> | null>(null)
  const seenGraph = useRef<string | null>(null)
  // 문서 상태와 지식그래프 상태가 같은 갱신에 함께 바뀌면(문서가 없던 조직의 첫 업로드) 한 문장으로 잇는다 —
  // 따로 알리면 뒤 문구가 같은 알림 칸을 덮어 「사용 가능」이 읽히지 않는다(#543).
  useEffect(() => {
    const parts: string[] = []
    const list = docList.data
    if (list) {
      const prev = seenStatus.current
      seenStatus.current = new Map(list.map(d => [d.id, d.status]))
      if (prev) parts.push(...list.filter(d => prev.get(d.id) !== d.status).map(d => `${d.name} ${STATUS_LABEL[d.status] || d.status}`)) // 처음 불러온 목록은 알리지 않는다
    }
    if (graphFreshness) {
      const prev = seenGraph.current
      seenGraph.current = graphFreshness
      if (prev !== null && prev !== graphFreshness) parts.push(`지식 ${FRESHNESS_LABEL[graphFreshness] || graphFreshness}`)
    }
    if (parts.length) setAnnounce(parts.join(', '))
  }, [docList.data, graphFreshness])

  // 동작 뒤 초점(#475): 파일을 고르면 레이블 칸으로, 업로드가 실패하면 그 문구로, 끝나거나 취소하면 「문서 업로드」 단추로.
  // 업로드 중에는 확인 단추가 비활성이 되고 끝나면 카드가 사라져 초점이 body 로 빠진다.
  useEffect(() => { if (pendingFile) focusSettled(labelRef.current, rootRef.current) }, [pendingFile])
  useEffect(() => { if (uploadError) focusSettled(uploadErrorRef.current, rootRef.current) }, [uploadError])
  const backToPick = () => focusSettled(pickRef.current, rootRef.current)

  const loadGraphStatus = async () => {
    try {
      const data = await getGraphStatus()
      setGraphFreshness(data.freshness)
    } catch { /* 3초마다 다시 묻는다 — 그동안 지난 신선도를 그대로 보인다(처음이면 배지가 늦게 뜬다) */ }
  }

  const handleRebuildGraph = async () => {
    const r = await runAction(rebuildGraph, setActionError, { fallback: '지식을 다시 정리하지 못했습니다. 다시 시도하세요.' })
    if (!r.ok) return
    setGraphFreshness('rebuilding')
    setTimeout(loadGraphStatus, 1500)
  }

  const load = docList.reload

  useEffect(() => {
    loadGraphStatus()
    const interval = setInterval(() => { load(); loadGraphStatus() }, 3000)
    return () => clearInterval(interval)
  }, [])

  const handleFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadError('')
    setPendingFile(file)
    setUploadLabel(file.name)
  }

  const cancelUpload = () => {
    setPendingFile(null)
    setUploadLabel('')
    setUploadError('')
    if (fileRef.current) fileRef.current.value = ''
  }

  const confirmUpload = async () => {
    if (!pendingFile || uploading) return
    setUploading(true)
    setUploadError('')
    try {
      await uploadDocument(pendingFile, uploadLabel.trim())
    } catch (e) {
      setUploadError(uploadErrorMessage(e, pendingFile.name))
      return
    } finally {
      setUploading(false)
    }
    cancelUpload()
    await load()
    backToPick()
  }

  const startEdit = (doc: DocumentOut) => {
    setEditingId(doc.id)
    setEditLabel(doc.name)
  }

  const saveEdit = async (id: string) => {
    const name = editLabel.trim()
    if (!name) return
    // 실패하면 편집칸을 열어 둔 채 문구를 보인다(#413).
    const r = await runAction(() => updateDocument(id, name), setActionError, { fallback: '문서 이름을 저장하지 못했습니다. 다시 시도하세요.' })
    if (!r.ok) return
    setEditingId(null)
    setEditLabel('')
    await load()
  }

  const handleDelete = async (id: string) => {
    const r = await runAction(() => deleteDocument(id), setActionError, { fallback: '문서를 삭제하지 못했습니다. 다시 시도하세요.' })
    if (!r.ok) return
    setExpandedChunks(prev => { const n = { ...prev }; delete n[id]; return n })
    await load()
    focusSettled(headRef.current, rootRef.current) // 누른 「삭제」가 사라졌다 — 초점이 body 로 빠지지 않게 제목으로
  }
  // 확인은 행 잠금(runRow) 밖에서 받는다 — 잠긴 단추로는 취소 뒤 초점이 돌아갈 수 없다(#542, #543).
  const askDelete = async (d: DocumentOut, opener: HTMLElement) => {
    if (await confirm(opener, { title: `${d.name} 삭제`, message: `「${d.name}」 문서를 삭제할까요? 지운 문서는 더 이상 답에 쓰이지 않고 되돌릴 수 없습니다.`, confirmLabel: '삭제' })) void runRow(d.id, () => handleDelete(d.id))
  }

  const toggleChunks = async (docId: string) => {
    if (expandedChunks[docId] !== undefined) {
      setExpandedChunks(prev => { const n = { ...prev }; delete n[docId]; return n })
      return
    }
    await loadChunks(docId)
  }

  const loadChunks = async (docId: string) => {
    setExpandedChunks(prev => ({ ...prev, [docId]: 'loading' }))
    const r = await settle(() => listDocumentChunks(docId))
    setExpandedChunks(prev => (prev[docId] === undefined ? prev : { ...prev, [docId]: r.ok ? r.value : { error: failureMessage(r.error, LOAD_FAILED) } }))
  }

  return (
    <div ref={rootRef} className="space-y-4">
      <h1 ref={headRef} tabIndex={-1} className="text-lg font-semibold outline-none">문서</h1>
      <div className="flex flex-wrap items-center gap-3">
        <input ref={fileRef} type="file" accept={DOCUMENT_ACCEPT}
          onChange={handleFileSelect} id="file-upload" hidden />
        <Button ref={pickRef} type="button" onClick={() => fileRef.current?.click()}>
          {uploading ? '올리는 중...' : '문서 올리기'}
        </Button>
        <InfoTip label="올릴 수 있는 형식">{DOCUMENT_KINDS}</InfoTip>
        {graphFreshness && (
          <span className="ml-auto flex items-center gap-2" data-testid="graph-freshness">
            <span className="text-xs text-muted-foreground">지식</span>
            <Badge variant={FRESHNESS_VARIANT[graphFreshness] || 'secondary'}>{FRESHNESS_LABEL[graphFreshness] || graphFreshness}</Badge>
            {graphFreshness === 'stale' && (
              <>
                <InfoTip label="정리 필요란?">새 문서의 내용은 바로 검색에 쓰입니다. 「다시 정리」를 누르면 문서 전체를 아우르는 요약이 새로 만들어지고, AI 사용량이 듭니다.</InfoTip>
                <Button size="sm" variant="outline" data-testid="rebuild-graph" onClick={handleRebuildGraph}>다시 정리</Button>
              </>
            )}
          </span>
        )}
      </div>

      <p role="status" className="sr-only">{announce}</p>

      {pendingFile && (
        <Card className="border-primary/30" data-testid="upload-modal">
          <CardContent className="space-y-2 pt-5">
            <div className="flex items-center gap-1">
              <Label htmlFor="upload-label">문서 이름</Label>
              <InfoTip label="문서 이름 설명">제품명·모델명으로 지정하면 검색이 정확해집니다.</InfoTip>
            </div>
            <div className="flex items-center gap-2">
              <Input ref={labelRef} id="upload-label" data-testid="upload-label-input" className="flex-1" value={uploadLabel}
                onChange={e => setUploadLabel(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && confirmUpload()} />
              <Button data-testid="upload-confirm" onClick={confirmUpload} disabled={uploading || !uploadLabel.trim()}>
                {uploading ? '업로드 중...' : '업로드'}
              </Button>
              <Button variant="destructive" onClick={() => { cancelUpload(); backToPick() }} disabled={uploading}>취소</Button>
            </div>
            <div className="text-xs text-muted-foreground">{pendingFile.name}</div>
            {uploadError && <p ref={uploadErrorRef} tabIndex={-1} role="alert" className="text-sm text-destructive">{uploadError}</p>}
          </CardContent>
        </Card>
      )}

      {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
      {docList.error && <LoadError message={docList.error} onRetry={docList.reload} />}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>파일명</TableHead>
            <TableHead>상태</TableHead>
            <TableHead>작업</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {docs.map(d => {
            const chunkState = expandedChunks[d.id]
            return (
              <React.Fragment key={d.id}>
                <TableRow>
                  <TableCell>
                    {editingId === d.id ? (
                      <span className="flex items-center gap-2">
                        <Input aria-label="문서 이름 수정" data-testid="edit-label-input" className="h-8 text-sm" value={editLabel}
                          onChange={e => setEditLabel(e.target.value)}
                          onKeyDown={e => e.key === 'Enter' && runRow(d.id, () => saveEdit(d.id))} autoFocus />
                        <Button size="sm" data-testid="save-label" disabled={isRowBusy(d.id)} onClick={() => runRow(d.id, () => saveEdit(d.id))}>저장</Button>
                        <Button size="sm" variant="destructive" disabled={isRowBusy(d.id)} onClick={() => { setEditingId(null); setEditLabel('') }}>취소</Button>
                      </span>
                    ) : (
                      <span className="flex items-center gap-2">
                        {d.name}
                        <button data-testid="edit-label" aria-label={`${d.name} 이름 수정`} disabled={isRowBusy(d.id)}
                          className="cursor-pointer rounded-sm text-xs text-foreground underline decoration-primary decoration-2 underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background" onClick={() => startEdit(d)}><span aria-hidden="true">✏️</span> 이름 수정</button>
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[d.status] || 'secondary'}>{STATUS_LABEL[d.status] || d.status}</Badge>
                    {d.error_message && <span className="ml-2 text-xs text-destructive">{d.error_message}</span>}
                  </TableCell>
                  <TableCell>
                    <Button size="sm" variant="secondary" className="mr-2" disabled={isRowBusy(d.id)} onClick={() => toggleChunks(d.id)} data-testid={`chunks-toggle-${d.id}`}>
                      {chunkState !== undefined ? '나눈 조각 닫기' : '나눈 조각 보기'}
                    </Button>
                    <Button size="sm" variant="destructive" disabled={isRowBusy(d.id)} aria-label={`${d.name} 삭제`} onClick={(e) => void askDelete(d, e.currentTarget)}>삭제</Button>
                  </TableCell>
                </TableRow>
                {chunkState !== undefined && (
                  <TableRow>
                    <TableCell colSpan={3} className="bg-muted/40 p-0">
                      <div className="p-3" data-testid={`chunks-panel-${d.id}`}>
                        {chunkState === 'loading' && <div className="text-sm text-muted-foreground">나눈 조각 불러오는 중...</div>}
                        {typeof chunkState === 'object' && !Array.isArray(chunkState) && <LoadError message={chunkState.error} onRetry={() => void loadChunks(d.id)} />}
                        {Array.isArray(chunkState) && chunkState.length === 0 && <div className="text-sm text-muted-foreground">나눈 조각 없음</div>}
                        {Array.isArray(chunkState) && chunkState.map(c => (
                          <div key={c.chunk_index} data-testid="chunk-item" className="mb-2 border-b border-border pb-2 text-xs">
                            <span className="mr-2 font-bold font-mono text-ink">#{c.chunk_index}</span>
                            <span data-testid="chunk-content" className="text-muted-foreground">{c.content.slice(0, 200)}{c.content.length > 200 ? '…' : ''}</span>
                          </div>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </React.Fragment>
            )
          })}
          {docList.data?.length === 0 && (
            <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">문서가 없습니다</TableCell></TableRow>
          )}
          {docList.loading && (
            <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">불러오는 중...</TableCell></TableRow>
          )}
        </TableBody>
      </Table>
      {dialog}
    </div>
  )
}
