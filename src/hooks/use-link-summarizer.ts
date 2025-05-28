// src/hooks/use-link-summarizer.ts
'use client';

import { useState, useEffect, useCallback } from 'react';
import type { SummarizedLink } from '@/types';
import { getStoredLinks, storeLinks, getStoredListName, storeListName } from '@/lib/local-storage';
import { summarizeWebsite } from '@/ai/flows/summarize-website';
import { useToast } from '@/hooks/use-toast';

export function useLinkSummarizer() {
  const [links, setLinks] = useState<SummarizedLink[]>([]);
  const [listName, setListName] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    setLinks(getStoredLinks());
    setListName(getStoredListName());
  }, []);

  const updateListName = useCallback(
    (newName: string) => {
      setListName(newName);
      storeListName(newName);
      toast({
        title: 'List Name Updated',
        description: `List name changed to "${newName}".`,
      });
    },
    [toast]
  );

  const addLink = useCallback(
    async (originalUrl: string) => {
      setIsLoading(true);
      const jinaUrl = `https://r.jina.ai/${originalUrl}`;
      
      let summaryToStore = "Summarization failed. You can manually edit this summary.";
      let titleSummaryToStore = originalUrl; // Default title is the URL itself
      let toastTitle = "Summarization Issue";
      let toastDescription = `Could not summarize ${originalUrl}. The link has been added to your list for manual editing.`;
      let toastVariant: 'destructive' | 'default' = 'destructive';

      try {
        const result = await summarizeWebsite({ url: jinaUrl });
        
        titleSummaryToStore = result.titleSummary || originalUrl; // Use AI title or fallback to URL

        const knownFailureMessages = [
          'Failed to retrieve website content.',
          'No summary available.',
          'Website content is too short to summarize (less than 1000 characters).'
        ];

        if (result.summary && !knownFailureMessages.includes(result.summary)) {
          summaryToStore = result.summary;
          toastTitle = 'Link Summarized';
          toastDescription = `Successfully summarized ${originalUrl}`;
          toastVariant = 'default';
        } else if (result.summary && knownFailureMessages.includes(result.summary)) {
          if (result.summary === 'Failed to retrieve website content.') {
            toastDescription = `Failed to retrieve content for ${originalUrl}. Link added for manual summary.`;
          } else if (result.summary === 'No summary available.') {
            toastDescription = `The AI could not generate a summary for ${originalUrl}. Link added for manual summary.`;
          } else if (result.summary === 'Website content is too short to summarize (less than 1000 characters).') {
            toastDescription = `The website content for ${originalUrl} is too short. Link added for manual summary.`;
          }
        }
        
      } catch (error) {
        console.error('Error summarizing website:', error);
        toastTitle = 'Error During Summarization';
        toastDescription = `An unexpected error occurred with ${originalUrl}. Link added for manual summary.`;
      } finally {
        const newLink: SummarizedLink = {
          id: crypto.randomUUID(),
          url: originalUrl, 
          titleSummary: titleSummaryToStore,
          summary: summaryToStore,
          createdAt: Date.now(),
        };
        const updatedLinks = [newLink, ...links];
        setLinks(updatedLinks);
        storeLinks(updatedLinks);
        
        toast({
          variant: toastVariant,
          title: toastTitle,
          description: toastDescription,
        });
        setIsLoading(false);
      }
    },
    [links, toast]
  );

  const deleteLink = useCallback(
    (id: string) => {
      const updatedLinks = links.filter((link) => link.id !== id);
      setLinks(updatedLinks);
      storeLinks(updatedLinks);
      toast({
        title: 'Link Deleted',
        description: 'The link has been removed from your list.',
      });
    },
    [links, toast]
  );

  const updateSummary = useCallback(
    // Note: This function only updates the main summary, not the titleSummary.
    // If titleSummary editing is needed later, this would need adjustment.
    (id: string, newSummary: string) => {
      const updatedLinks = links.map((link) =>
        link.id === id ? { ...link, summary: newSummary, updatedAt: Date.now() } : link
      );
      setLinks(updatedLinks);
      storeLinks(updatedLinks);
      toast({
        title: 'Summary Updated',
        description: 'The summary has been successfully updated.',
      });
    },
    [links, toast]
  );

  const exportToMarkdown = useCallback(() => {
    if (links.length === 0) {
      toast({
        variant: 'destructive',
        title: 'No links to export',
        description: 'Add some links before exporting.',
      });
      return;
    }

    // Title summary is not included in the markdown export for simplicity,
    // as the request was primarily for display.
    const markdownHeader = `# ${listName}\n\n`;
    const markdownBody = links
      .map((link) => `## [${link.url}](${link.url})\n\n${link.summary}\n\n---\n`)
      .join('\n');
    
    const markdownContent = markdownHeader + markdownBody;

    const blob = new Blob([markdownContent], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const filename = listName ? `${listName.replace(/\s+/g, '_').toLowerCase()}_summaries.md` : 'summarized_links.md';
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({
      title: 'Export Successful',
      description: `Your list "${listName}" has been exported.`,
    });
  }, [links, listName, toast]);

  const clearAllLinks = useCallback(() => {
    setLinks([]);
    storeLinks([]);
    toast({
      title: 'All Links Cleared',
      description: 'Your list of links has been cleared.',
    });
  }, [toast]);

  const importFromMarkdown = useCallback((file: File) => {
    setIsLoading(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (!content) {
        toast({
          variant: 'destructive',
          title: 'Import Failed',
          description: 'The file is empty or could not be read.',
        });
        setIsLoading(false);
        return;
      }

      try {
        const lines = content.split('\n');
        let newListName = listName; 
        let contentToParse = content;

        if (lines.length > 0 && lines[0].startsWith('# ')) {
          newListName = lines[0].substring(2).trim();
          updateListName(newListName); 
          contentToParse = lines.slice(1).join('\n').trim(); 
        }
        
        const importedLinks: SummarizedLink[] = [];
        const sections = contentToParse.split('---').map(s => s.trim()).filter(s => s);

        sections.forEach(section => {
          const urlMatch = section.match(/^## \[(.*?)\]\((.*?)\)/);
          if (urlMatch && urlMatch[1] && urlMatch[2]) {
            const url = urlMatch[2];
            const summary = section.substring(urlMatch[0].length).trim();
            if (summary) {
              importedLinks.push({
                id: crypto.randomUUID(),
                url: url,
                titleSummary: url, // Default titleSummary to URL for imported items
                summary: summary,
                createdAt: Date.now(),
              });
            }
          }
        });
        
        if (importedLinks.length === 0 && sections.length > 0 && !contentToParse.startsWith('# ')) {
           toast({
            variant: 'destructive',
            title: 'Import Error',
            description: 'No valid links found in the Markdown file. Please ensure it follows the exported format (e.g., ## [URL_TEXT](URL_LINK) --- SUMMARY ---).',
          });
           setIsLoading(false);
          return;
        }
        
        if (importedLinks.length === 0 && sections.length === 0 && lines.length > 0 && !lines[0].startsWith('# ')) {
           toast({
            variant: 'destructive',
            title: 'Import Failed',
            description: 'No content found in the file or it is not in the correct Markdown format.',
          });
           setIsLoading(false);
          return;
        }

        const currentLinkUrls = new Set(links.map(link => link.url));
        const newUniqueLinks = importedLinks.filter(il => !currentLinkUrls.has(il.url));
        
        const updatedLinks = [...newUniqueLinks, ...links].sort((a, b) => b.createdAt - a.createdAt);
        
        setLinks(updatedLinks);
        storeLinks(updatedLinks);
        toast({
          title: 'Import Successful',
          description: `${newUniqueLinks.length} new link(s) imported into "${newListName}". ${importedLinks.length - newUniqueLinks.length} duplicate(s) ignored.`,
        });

      } catch (error) {
        console.error('Error parsing Markdown file:', error);
        toast({
          variant: 'destructive',
          title: 'Import Failed',
          description: 'Could not parse the Markdown file. Please ensure it is correctly formatted.',
        });
      } finally {
        setIsLoading(false);
      }
    };
    reader.onerror = () => {
      toast({
          variant: 'destructive',
          title: 'File Read Error',
          description: 'Could not read the selected file.',
        });
      setIsLoading(false);
    }
    reader.readAsText(file);
  }, [links, toast, listName, updateListName]);


  return {
    links,
    listName,
    isLoading,
    addLink,
    deleteLink,
    updateSummary,
    exportToMarkdown,
    clearAllLinks,
    importFromMarkdown,
    updateListName,
  };
}
